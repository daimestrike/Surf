import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { taskScope } from "@/lib/tasks";
import { stageLabel } from "@/lib/pipeline";
import { formatMsk } from "@/lib/msk";
import { matchScore, top, type SearchItem } from "@/lib/search";

const PER_GROUP = 6;
const day = (d: Date) => formatMsk(d, { day: "numeric", month: "short", year: undefined, hour: undefined, minute: undefined });

/**
 * Поиск по всем разделам, которые открыты сотруднику. Закрытый раздел не
 * ищется вовсе — иначе поиск стал бы обходом настроек доступа
 */
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 80);
  if (q.length < 2) return NextResponse.json({ groups: [] });
  const can = (k: Parameters<typeof session.sections.includes>[0]) => session.sections.includes(k);
  const now = new Date();

  const [users, leads, events, tasks, articles, groups] = await Promise.all([
    can("users")
      ? prisma.user.findMany({
          where: { isDuplicate: false },
          select: { id: true, firstName: true, lastName: true, username: true, phoneDigits: true, bizField: true, legalName: true, stage: true, isStaff: true, paidUntil: true },
        })
      : [],
    can("pipeline")
      ? prisma.lead.findMany({
          where: { status: { notIn: ["paid"] } },
          select: { id: true, firstName: true, lastName: true, username: true, phoneDigits: true, legalName: true, city: true, status: true },
        })
      : [],
    can("events")
      ? prisma.event.findMany({
          where: { isActive: true, date: { gte: new Date(now.getTime() - 90 * 86_400_000) } },
          select: { id: true, title: true, date: true, status: true },
        })
      : [],
    can("tasks")
      ? (async () => {
          const scope = await taskScope(session);
          if (!scope.all && !scope.staff) return [];
          return prisma.task.findMany({
            where: { doneAt: null, ...(scope.all ? {} : { assigneeId: scope.staff!.id }) },
            select: { id: true, title: true, dueAt: true },
          });
        })()
      : [],
    can("knowledge") ? prisma.knowledgeArticle.findMany({ select: { id: true, title: true } }) : [],
    can("club_groups") ? prisma.clubGroup.findMany({ where: { isActive: true }, select: { id: true, name: true, city: true } }) : [],
  ]);

  const result: Array<{ key: string; label: string; items: SearchItem[] }> = [];
  const push = (key: string, label: string, items: SearchItem[]) => { if (items.length) result.push({ key, label, items }); };

  push("users", "Резиденты", top(users.map(u => {
    const score = matchScore(q, [`${u.firstName} ${u.lastName ?? ""}`, `${u.lastName ?? ""} ${u.firstName}`, u.username, u.legalName, u.bizField], u.phoneDigits);
    if (score === null) return null;
    const until = u.paidUntil ? `до ${day(u.paidUntil)}` : "";
    const what = u.isStaff ? "Сотрудник" : stageLabel(u.stage);
    return {
      kind: "user" as const, id: u.id, score: score + (u.stage === "left" ? -15 : 0),
      title: `${u.firstName} ${u.lastName ?? ""}`.trim(),
      subtitle: [what, !u.isStaff && u.stage !== "left" ? until : "", u.username ? `@${u.username}` : ""].filter(Boolean).join(" · "),
    };
  }), PER_GROUP));

  push("leads", "Заявки", top(leads.map(l => {
    const score = matchScore(q, [`${l.firstName} ${l.lastName ?? ""}`, `${l.lastName ?? ""} ${l.firstName}`, l.username, l.legalName, l.city], l.phoneDigits);
    if (score === null) return null;
    return {
      kind: "lead" as const, id: l.id, score: score + (l.status === "rejected" ? -15 : 0),
      title: `${l.firstName} ${l.lastName ?? ""}`.trim(),
      subtitle: ["Заявка", stageLabel(l.status), l.username ? `@${l.username}` : ""].filter(Boolean).join(" · "),
    };
  }), PER_GROUP));

  push("events", "Мероприятия", top(events.map(e => {
    const score = matchScore(q, [e.title]);
    if (score === null) return null;
    const upcoming = e.date >= now;
    return {
      kind: "event" as const, id: e.id, href: `/events?event=${e.id}`,
      // Будущие выше прошедших: ищут обычно ближайшую встречу
      score: score + (upcoming ? 10 : 0),
      title: e.title,
      subtitle: [formatMsk(e.date, { day: "numeric", month: "long", year: undefined }), e.status === "cancelled" ? "отменено" : upcoming ? "" : "прошло"].filter(Boolean).join(" · "),
    };
  }), PER_GROUP));

  push("tasks", "Задачи", top(tasks.map(t => {
    const score = matchScore(q, [t.title]);
    if (score === null) return null;
    return {
      kind: "task" as const, id: t.id, href: `/tasks?task=${t.id}`, score, title: t.title,
      subtitle: t.dueAt ? `срок ${day(t.dueAt)}${t.dueAt < now ? " · просрочена" : ""}` : "без срока",
    };
  }), PER_GROUP));

  push("articles", "База знаний", top(articles.map(a => {
    const score = matchScore(q, [a.title]);
    return score === null ? null : { kind: "article" as const, id: a.id, href: `/knowledge?article=${a.id}`, score, title: a.title, subtitle: "Статья" };
  }), PER_GROUP));

  push("groups", "Группы клуба", top(groups.map(g => {
    const score = matchScore(q, [g.name, g.city]);
    return score === null ? null : { kind: "group" as const, id: g.id, href: `/club-groups?group=${g.id}`, score, title: g.name, subtitle: g.city || "Группа" };
  }), PER_GROUP));

  // Группа с лучшим совпадением — выше: набрали название мероприятия — оно первым
  result.sort((a, b) => b.items[0].score - a.items[0].score);
  return NextResponse.json({ groups: result });
}
