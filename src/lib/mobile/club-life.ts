import { prisma } from "@/lib/prisma";
import { daysLeft, membershipLabel, membershipState } from "@/lib/membership";
import { searchResidents } from "@/lib/resident-search";
import { formatMsk } from "@/lib/msk";
import { formatPeriod } from "@/lib/mastermind-view";
import { ApiError } from "./http";
import { cardsOf } from "./card";
import { askManager } from "./club";
import type { Resident } from "./auth";

/**
 * Клубная жизнь резидента сверх мероприятий: его группы и встречи
 * мастермайндов, членство, поиск по резидентам с знакомством через
 * менеджера. Всё берётся из тех же таблиц, что ведёт панель.
 */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Простой ограничитель частоты: дорогие и шумные действия из приложения */
const hits = new Map<string, number[]>();
function throttle(key: string, limit: number, windowMs: number, message: string) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter(t => now - t < windowMs);
  if (recent.length >= limit) throw new ApiError(429, "too_many", message);
  recent.push(now);
  hits.set(key, recent);
}

function requireMember(u: Resident) {
  if (u.isStaff) return;
  const state = membershipState(u.paidUntil);
  if (state !== "active" && state !== "expiring") {
    throw new ApiError(403, "membership", "Раздел доступен резидентам с действующим членством.");
  }
}

// ─── Группы и мастермайнды ───────────────────────────────────────────────────

/**
 * Группы, в которых состоит резидент: состав (визитками), куратор и ближайшие
 * встречи мастермайнда с его участием.
 */
export async function myGroups(u: Resident, req: Request) {
  const memberships = await prisma.groupMembership.findMany({
    where: { userId: u.id, to: null, group: { isActive: true } },
    include: { group: { include: { curator: { select: { firstName: true, lastName: true } } } } },
    orderBy: { group: { order: "asc" } },
  });

  const now = new Date();
  const dayAgo = new Date(now.getTime() - 24 * 3600_000);
  const groups = [];
  for (const m of memberships) {
    const g = m.group;
    const withMine = { registrations: { where: { userId: u.id } } };
    const [members, meetings, past] = await Promise.all([
      prisma.groupMembership.findMany({
        where: { groupId: g.id, to: null, userId: { not: u.id }, user: { status: { not: "blocked" }, isDuplicate: false } },
        select: { userId: true }, orderBy: { from: "asc" },
      }),
      prisma.mastermindMeeting.findMany({
        where: { groupId: g.id, isActive: true, OR: [{ date: { gte: dayAgo } }, { endDate: { gte: now } }] },
        orderBy: { date: "asc" }, take: 6, include: withMine,
      }),
      // Прошедшие встречи, где резидент был в списке, — с отметкой посещения
      prisma.mastermindMeeting.findMany({
        where: { groupId: g.id, date: { lt: dayAgo }, OR: [{ endDate: null }, { endDate: { lt: now } }], registrations: { some: { userId: u.id } } },
        orderBy: { date: "desc" }, take: 8, include: withMine,
      }),
    ]);
    groups.push({
      id: g.id,
      name: g.name,
      kind: g.kind,
      kindLabel: g.kind === "mastermind" ? "Мастермайнд-группа" : g.kind === "city" ? "Городская группа" : "Группа клуба",
      city: g.city,
      description: g.description,
      curator: g.curator ? `${g.curator.firstName}${g.curator.lastName ? " " + g.curator.lastName : ""}` : null,
      since: m.from.toISOString(),
      members: await cardsOf(members.map(x => x.userId), u, req),
      meetings: meetings.map(meetingView),
      past: past.map(meetingView),
    });
  }
  return { groups };
}

type MeetingRow = Awaited<ReturnType<typeof prisma.mastermindMeeting.findMany<{
  include: { registrations: true };
}>>>[number];

function meetingView(mt: MeetingRow) {
  const reg = mt.registrations[0];
  return {
    id: mt.id,
    title: mt.title,
    description: mt.description,
    date: mt.date.toISOString(),
    endDate: mt.endDate?.toISOString() ?? null,
    period: mt.endDate ? formatPeriod(mt.date, mt.endDate) : null,
    location: mt.location,
    /** registered | cancelled | none — список ведёт менеджер, резидент видит */
    participation: !reg ? "none" : reg.cancelled ? "cancelled" : "registered",
    /** Отметка посещения из панели: true — был, false — не был, null — не отмечено */
    attended: reg?.attended ?? null,
  };
}

/** «Не смогу прийти» / «Хочу на встречу» — решает менеджер, приложение передаёт */
export async function meetingRequest(u: Resident, meetingId: string, kind: string) {
  const mt = await prisma.mastermindMeeting.findUnique({ where: { id: meetingId }, include: { group: { select: { id: true, name: true } } } });
  if (!mt || !mt.isActive) throw new ApiError(404, "not_found", "Встреча не найдена.");
  const member = await prisma.groupMembership.findFirst({ where: { userId: u.id, groupId: mt.groupId, to: null }, select: { id: true } });
  if (!member) throw new ApiError(403, "not_member", "Вы не состоите в этой группе.");
  if (kind !== "skip" && kind !== "join") throw new ApiError(400, "bad_kind", "Неизвестное действие.");
  throttle(`mm:${u.id}:${meetingId}`, 2, 3600_000, "Запрос уже у менеджера — он ответит в чате.");

  const what = kind === "skip" ? "не сможет прийти на встречу" : "хочет на встречу";
  const when = formatMsk(mt.date);
  await askManager(
    u,
    `${kind === "skip" ? "🙅" : "🙋"} ${kind === "skip" ? "Не смогу прийти" : "Хочу участвовать"}: «${mt.title}», ${when} (${mt.group.name})`,
    `${kind === "skip" ? "🙅" : "🙋"} <b>Резидент ${what}</b>\n«${esc(mt.title)}», ${esc(when)}\nГруппа: ${esc(mt.group.name)}`,
  );
  return { notice: "Передали менеджеру — ответ придёт в чат." };
}

// ─── Членство ────────────────────────────────────────────────────────────────

export async function myMembership(u: Resident) {
  const tariff = u.tariffId ? await prisma.tariff.findUnique({ where: { id: u.tariffId }, select: { title: true } }) : null;
  return {
    state: u.isStaff ? "staff" : membershipState(u.paidUntil),
    label: u.isStaff ? "Сотрудник клуба" : membershipLabel(u.paidUntil),
    paidUntil: u.paidUntil?.toISOString() ?? null,
    daysLeft: u.paidUntil ? daysLeft(u.paidUntil) : null,
    tariff: tariff?.title ?? null,
  };
}

/** «Продлить членство» — дальше менеджер, как с любым запросом из бота */
export async function membershipRequest(u: Resident, kind: string, comment: string) {
  if (kind !== "renew") throw new ApiError(400, "bad_kind", "Неизвестный запрос.");
  throttle(`ms:${u.id}:${kind}`, 1, 6 * 3600_000, "Запрос уже у менеджера — он ответит в чате.");
  const note = comment.trim().slice(0, 500);
  const label = membershipLabel(u.paidUntil);
  const title = "Хочу продлить членство";
  await askManager(
    u,
    `💳 ${title}${note ? `\n${note}` : ""}`,
    `💳 <b>Резидент хочет продлить членство</b>\nСейчас: ${esc(label)}${note ? `\n\n${esc(note)}` : ""}`,
  );
  return { notice: "Передали менеджеру — он свяжется с вами в чате." };
}

// ─── Поиск по резидентам ─────────────────────────────────────────────────────

/**
 * Поиск по открытым анкетам — тот же, что у команды в боте (/find). Резиденту
 * показываем визитки без контактов: знакомство — через менеджера, как в кофе.
 */
export async function findResidents(u: Resident, query: string, req: Request) {
  requireMember(u);
  const q = query.replace(/\s+/g, " ").trim();
  // Двух букв хватает: «ИИ», «HR», «1С»
  if (q.length < 2) throw new ApiError(400, "short", "Опишите подробнее, кого ищете.");
  throttle(`find:${u.id}`, 15, 3600_000, "Слишком много поисков подряд — попробуйте через час.");
  const result = await searchResidents(q, u.id);
  const cards = await cardsOf(result.found.map(f => f.id), u, req);
  const why = new Map(result.found.map(f => [f.id, f.why]));
  // Код визитки — как QR в руках: по нему добавляют в знакомые. Из поиска его
  // не отдаём, если вы ещё не знакомы, — знакомство идёт через менеджера
  return {
    scanned: result.scanned,
    results: cards.map(card => ({
      card: card.isContact ? card : { ...card, code: "", shareUrl: "" },
      why: why.get(card.userId) ?? "",
    })),
  };
}

/** «Познакомьте нас» — менеджер представит людей друг другу */
export async function requestIntro(u: Resident, targetId: string, note: string) {
  requireMember(u);
  if (targetId === u.id) throw new ApiError(400, "self", "Это вы 🙂");
  const t = await prisma.user.findUnique({ where: { id: targetId }, select: { firstName: true, lastName: true, username: true, bizField: true, status: true, isDuplicate: true } });
  if (!t || t.status === "blocked" || t.isDuplicate) throw new ApiError(404, "not_found", "Резидент не найден.");
  throttle(`intro:${u.id}`, 10, 24 * 3600_000, "Сегодня запросов на знакомство уже много — продолжим завтра.");
  throttle(`intro:${u.id}:${targetId}`, 1, 24 * 3600_000, "Запрос уже у менеджера — он скоро ответит.");
  const name = `${t.firstName}${t.lastName ? " " + t.lastName : ""}`;
  const text = note.trim().slice(0, 500);
  await askManager(
    u,
    `🤝 Хочу познакомиться: ${name}${text ? `\n${text}` : ""}`,
    `🤝 <b>Резидент просит познакомить</b>\nС кем: ${esc(name)}${t.username ? ` @${esc(t.username)}` : ""}${t.bizField ? ` — ${esc(t.bizField)}` : ""}${text ? `\n\nЗачем: ${esc(text)}` : ""}`,
  );
  return { notice: `Передали менеджеру — он свяжется и познакомит вас.` };
}
