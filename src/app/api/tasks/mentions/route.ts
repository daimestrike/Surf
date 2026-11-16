import { denyUnlessSection, getSession, canSeeAnalytics } from "@/lib/auth";
import { canAccessPath } from "@/lib/section-access";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { statRefs } from "@/lib/task-stats";
import { STATIC_REFS, matchesQuery, refMatches, type RefOption } from "@/lib/task-refs";

const name = (p: { firstName: string; lastName: string | null }) => `${p.firstName} ${p.lastName ?? ""}`.trim();

/**
 * Подсказки для @ в задачах: сотрудники, резиденты, заявки, мероприятия,
 * группы, мастермайнды, рассылки и все страницы панели с частыми действиями.
 * ?q= — поиск; пусто — самое нужное: сотрудники, действия и списки.
 *
 * Ищем в памяти, а не через LIKE: SQLite не сравнивает кириллицу без учёта
 * регистра, и «Ива» не находил «иван». Записей — сотни, это дёшево
 */
export async function GET(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("tasks");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 60);
  const hit = (text: string) => !q || matchesQuery(text, q);
  // Ссылки на аналитику и цифры выручки — только тем, кому она открыта
  const analytics = await canSeeAnalytics(session);
  // Разделы супер-админа (счета, тарифы, сценарий бота, администраторы,
  // боты) остальным в подсказках не показываем — туда их всё равно не пустят
  const superAdmin = session.role === "super_admin";
  const allowed = (href: string) =>
    (analytics || !href.startsWith("/analytics")) &&
    (superAdmin || !/^\/(finance|sales|presale|admins|settings|surveys)(\b|\/|\?|$)/.test(href));

  const [people, leads, events, groups, meetings, broadcasts, stats] = await Promise.all([
    prisma.user.findMany({ where: { isDuplicate: false }, select: { id: true, firstName: true, lastName: true, username: true, bizField: true, stage: true, isStaff: true }, orderBy: { firstName: "asc" } }),
    q ? prisma.lead.findMany({ where: { status: { notIn: ["paid", "rejected"] } }, select: { id: true, firstName: true, lastName: true, username: true }, orderBy: { createdAt: "desc" }, take: 500 }) : [],
    q ? prisma.event.findMany({ select: { id: true, title: true, date: true }, orderBy: { date: "desc" }, take: 300 }) : [],
    q ? prisma.clubGroup.findMany({ where: { isActive: true }, select: { id: true, name: true } }) : [],
    q ? prisma.mastermindMeeting.findMany({ select: { id: true, title: true, date: true }, orderBy: { date: "desc" }, take: 200 }) : [],
    q ? prisma.broadcast.findMany({ select: { id: true, name: true }, orderBy: { createdAt: "desc" }, take: 200 }) : [],
    statRefs(q, analytics),
  ]);
  const day = (d: Date) => d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", timeZone: "Europe/Moscow" });
  const personHit = (p: { firstName: string; lastName: string | null; username?: string | null }) => hit(`${name(p)} ${p.username ?? ""}`);

  const out: RefOption[] = [
    ...people.filter(p => p.isStaff && personHit(p)).slice(0, 8)
      .map(s => ({ kind: "staff" as const, label: name(s), href: `/users/${s.id}`, hint: "получит уведомление" })),
    ...(q ? people.filter(p => !p.isStaff && personHit(p)).slice(0, 8) : [])
      .map(r => ({ kind: "resident" as const, label: name(r), href: `/users/${r.id}`, hint: r.stage === "left" ? "вышел из клуба" : r.bizField ?? undefined })),
    ...leads.filter(personHit).slice(0, 5)
      .map(l => ({ kind: "lead" as const, label: name(l), href: `/pipeline?card=lead:${l.id}`, hint: "заявка в воронке" })),
    ...stats,
    ...STATIC_REFS.filter(r => (q ? refMatches(r, q) : r.kind !== "page") && allowed(r.href)),
    ...events.filter(e => hit(e.title)).slice(0, 5).map(e => ({ kind: "event" as const, label: e.title, href: "/events", hint: day(e.date) })),
    ...groups.filter(g => hit(g.name)).slice(0, 5).map(g => ({ kind: "group" as const, label: g.name, href: "/club-groups" })),
    ...meetings.filter(m => hit(m.title)).slice(0, 5).map(m => ({ kind: "mastermind" as const, label: m.title, href: "/mastermind", hint: day(m.date) })),
    ...broadcasts.filter(b => hit(b.name)).slice(0, 5).map(b => ({ kind: "broadcast" as const, label: b.name, href: "/broadcasts" })),
  ];
  return NextResponse.json(out.filter(item => canAccessPath(item.href, session.sections, session.role === "super_admin")).slice(0, 40));
}
