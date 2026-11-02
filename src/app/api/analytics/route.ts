import { denyUnlessSection, denyUnlessAnalytics } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { buildRevenue, type RevenueSource } from "@/lib/revenue";
import { prisma } from "@/lib/prisma";
import { membershipState } from "@/lib/membership";
import { isPaying } from "@/lib/resident-state";
import { mskParts } from "@/lib/msk";
import { stageLabel } from "@/lib/pipeline";

/**
 * Аналитика клуба одним запросом.
 *
 * Данных немного (сотни резидентов, десятки мероприятий), поэтому считаем в
 * JS поверх простых выборок, а не через сложный SQL: так каждую цифру легко
 * проверить и поправить. Период — последние N месяцев по МСК.
 */

const monthKey = (d: Date) => { const p = mskParts(d); return `${p.year}-${String(p.month + 1).padStart(2, "0")}`; };
const monthLabel = (key: string) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("ru-RU", { month: "short", year: "2-digit", timeZone: "UTC" });
};
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const days = (a: Date, b: Date) => Math.max(0, (b.getTime() - a.getTime()) / 86_400_000);
const fullName = (u: { firstName: string; lastName: string | null }) => `${u.firstName} ${u.lastName ?? ""}`.trim();

/** Ключи последних N месяцев, от старого к новому, включая текущий */
function lastMonths(n: number, now: Date): string[] {
  const p = mskParts(now);
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(p.year, p.month - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

export async function GET(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("analytics");
  if (sectionDenied) return sectionDenied;
  const denied = await denyUnlessAnalytics();
  if (denied) return denied;

  const now = new Date();
  const monthsBack = Math.min(24, Math.max(1, Number(req.nextUrl.searchParams.get("months")) || 6));
  const months = lastMonths(monthsBack, now);
  const since = new Date(`${months[0]}-01T00:00:00+03:00`);
  const byMonth = <T>(items: T[], at: (t: T) => Date | null | undefined) => {
    const m = new Map(months.map(k => [k, 0]));
    for (const it of items) { const d = at(it); if (!d) continue; const k = monthKey(d); if (m.has(k)) m.set(k, m.get(k)! + 1); }
    return months.map(k => ({ key: k, label: monthLabel(k), value: m.get(k)! }));
  };

  const [users, leads, events, groups, coffee, tasks, stageLogs, reasons] = await Promise.all([
    prisma.user.findMany({
      where: { isDuplicate: false, isStaff: false },
      select: {
        id: true, firstName: true, lastName: true, status: true, stage: true, source: true, createdAt: true, joinedAt: true, paidUntil: true,
        leftAt: true, leftReason: true, bizField: true, tariff: { select: { id: true, title: true } },
        memberships: { where: { to: null }, select: { groupId: true } },
        registrations: { select: { status: true, attended: true, createdAt: true, event: { select: { id: true, date: true, price: true, isFree: true } } } },
        coffeeAsA: { select: { status: true } }, coffeeAsB: { select: { status: true } },
        dialogs: { select: { updatedAt: true }, orderBy: { updatedAt: "desc" }, take: 1 },
      },
    }),
    prisma.lead.findMany({
      select: { id: true, status: true, source: true, request: true, role: true, city: true, createdAt: true, updatedAt: true, rejectReason: true, step: true, invitedAt: true, userId: true, tariff: { select: { title: true, price: true } } },
    }),
    prisma.event.findMany({
      where: { isActive: true },
      select: {
        id: true, title: true, date: true, price: true, isFree: true, maxParticipants: true, groupId: true,
        category: { select: { name: true } },
        registrations: { select: { status: true, attended: true, userId: true, paidAmount: true } },
        guests: { select: { status: true, attended: true, paidAmount: true } },
      },
      orderBy: { date: "desc" },
    }),
    prisma.clubGroup.findMany({
      where: { isActive: true },
      select: { id: true, name: true, kind: true, memberships: { where: { to: null }, select: { userId: true } } },
    }),
    prisma.coffeeMatch.findMany({ select: { status: true, rating: true, createdAt: true, introducedAt: true } }),
    prisma.task.findMany({ where: { forWhom: "manager" }, select: { doneAt: true, dueAt: true, kind: true, assignee: { select: { firstName: true, lastName: true } } } }),
    prisma.stageLog.findMany({ where: { createdAt: { gte: since } }, select: { leadId: true, userId: true, from: true, to: true, createdAt: true } }),
    prisma.reasonOption.findMany({ select: { scope: true, label: true } }),
  ]);

  // ── Резиденты ──────────────────────────────────────────────────────────────
  const inClub = users.filter(u => u.stage !== "left" && u.status === "active");
  const stateOf = (u: (typeof users)[number]) => membershipState(u.paidUntil, now);
  const residents = {
    /** Резиденты в собственном смысле — у кого членство оплачено на сегодня */
    // Сотрудников в выборке нет (isStaff: false в запросе), Telegram ID для оплаты не важен
    paying: users.filter(u => isPaying({ ...u, isStaff: false, telegramId: null }, now)).length,
    total: inClub.length,
    onboarding: inClub.filter(u => u.stage === "onboarding").length,
    active: inClub.filter(u => stateOf(u) === "active").length,
    expiring: inClub.filter(u => stateOf(u) === "expiring").length,
    expired: inClub.filter(u => stateOf(u) === "expired").length,
    noMembership: inClub.filter(u => stateOf(u) === "none").length,
    left: users.filter(u => u.stage === "left").length,
    leftInPeriod: users.filter(u => u.leftAt && u.leftAt >= since).length,
    joinedInPeriod: users.filter(u => u.createdAt >= since).length,
    joinedByMonth: byMonth(users, u => u.createdAt),
    leftByMonth: byMonth(users.filter(u => u.stage === "left"), u => u.leftAt),
    byTariff: countBy(inClub, u => u.tariff?.title ?? "Без тарифа"),
    bySource: countBy(inClub, u => ({ manual: "Вручную", excel: "Импорт", bot_group: "Из чата", bot_start: "Сам написал боту", sales: "Продажи" } as Record<string, string>)[u.source] ?? u.source),
    byField: countBy(inClub.filter(u => u.bizField), u => u.bizField!.trim()).slice(0, 12),
    leaveReasons: countBy(users.filter(u => u.stage === "left"), u => u.leftReason ?? "Не указана"),
    // Численность клуба на конец каждого месяца: вошёл до этой даты и ещё не
    // вышел. Вход — дата вступления, а без неё — дата карточки. Раньше это
    // считалось в блоке кофе, а страница брала из резидентов — undefined
    // ронял вкладку «Резиденты и группы» целиком
    inClubByMonth: months.map(k => {
      const [y, m] = k.split("-").map(Number);
      const end = new Date(`${y + (m === 12 ? 1 : 0)}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01T00:00:00+03:00`);
      const at = end > now ? now : end;
      return {
        key: k, label: monthLabel(k),
        value: users.filter(u => (u.joinedAt ?? u.createdAt) < at && (!u.leftAt || u.leftAt >= at) && (u.stage !== "left" || u.leftAt)).length,
      };
    }),
    /** Кто не был ни на одном мероприятии за 90 дней и не писал боту — риск оттока */
    atRisk: inClub
      .filter(u => {
        const recent = u.registrations.some(r => r.status === "paid" && days(r.event.date, now) <= 90 && r.event.date <= now);
        const talked = u.dialogs[0] && days(u.dialogs[0].updatedAt, now) <= 60;
        return !recent && !talked && days(u.createdAt, now) > 30;
      })
      .map(u => ({ id: u.id, name: fullName(u), paidUntil: u.paidUntil, state: stateOf(u) }))
      .sort((a, b) => (a.paidUntil ? +new Date(a.paidUntil) : 0) - (b.paidUntil ? +new Date(b.paidUntil) : 0))
      .slice(0, 15),
  };

  // Удержание: сколько из вошедших N месяцев назад всё ещё в клубе
  const retention = months.map(k => {
    const cohort = users.filter(u => monthKey(u.createdAt) === k);
    const kept = cohort.filter(u => u.stage !== "left" && u.status === "active").length;
    return { key: k, label: monthLabel(k), cohort: cohort.length, kept, pct: pct(kept, cohort.length) };
  });

  // ── Воронка ────────────────────────────────────────────────────────────────
  const periodLeads = leads.filter(l => l.createdAt >= since);
  const order = ["new", "contacted", "approved", "meeting", "verification", "contract", "awaiting_payment", "awaiting_proof", "proof_sent", "paid"];
  const rank = (s: string) => order.indexOf(s);
  /** Сколько заявок дошли хотя бы до стадии — по журналу переходов и текущему статусу */
  const reachedLog = new Map<string, Set<string>>();
  for (const l of stageLogs) if (l.leadId) { for (const st of order.slice(0, rank(l.to) + 1)) { if (!reachedLog.has(st)) reachedLog.set(st, new Set()); reachedLog.get(st)!.add(l.leadId); } }
  const reached = (st: string) => periodLeads.filter(l => rank(l.status) >= rank(st) || reachedLog.get(st)?.has(l.id)).length;
  const funnelSteps = [
    { key: "new", label: "Написали боту" },
    { key: "contacted", label: "Выбрали тариф" },
    { key: "approved", label: "Одобрены" },
    { key: "meeting", label: "Встреча" },
    { key: "verification", label: "Верификация" },
    { key: "contract", label: "Договор" },
    { key: "awaiting_payment", label: "Ждём оплату" },
    { key: "paid", label: "Оплатили" },
  ].map(s => ({ ...s, value: reached(s.key) }));
  const paidLeads = periodLeads.filter(l => l.status === "paid");
  const funnel = {
    total: periodLeads.length,
    paid: paidLeads.length,
    rejected: periodLeads.filter(l => l.status === "rejected").length,
    inProgress: periodLeads.filter(l => !["paid", "rejected"].includes(l.status)).length,
    conversion: pct(paidLeads.length, periodLeads.length),
    avgDaysToPaid: paidLeads.length ? Math.round(paidLeads.reduce((s, l) => s + days(l.createdAt, l.updatedAt), 0) / paidLeads.length) : null,
    steps: funnelSteps,
    byStage: countBy(leads.filter(l => !["paid", "rejected"].includes(l.status)), l => stageLabel(l.status)),
    leadsByMonth: byMonth(leads, l => l.createdAt),
    paidByMonth: byMonth(leads.filter(l => l.status === "paid"), l => l.updatedAt),
    bySource: countBy(periodLeads, l => l.source || "без метки").map(r => ({ ...r, paid: periodLeads.filter(l => (l.source || "без метки") === r.label && l.status === "paid").length })),
    byRequest: countBy(periodLeads.filter(l => l.request), l => ({ decisions: "Решения", ceiling: "Потолок", people: "Люди", focus: "Фокус" } as Record<string, string>)[l.request!] ?? l.request!),
    byRole: countBy(periodLeads.filter(l => l.role), l => (l.role === "owner" ? "Владелец" : "Топ-менеджер")),
    byCity: countBy(periodLeads.filter(l => l.city), l => (l.city === "krd" ? "Краснодар" : "Другой город")),
    rejectReasons: countBy(periodLeads.filter(l => l.status === "rejected"), l => l.rejectReason ?? "Не указана"),
    dropOffStep: countBy(periodLeads.filter(l => l.status === "new" && l.step), l => l.step!),
  };

  // ── Мероприятия ────────────────────────────────────────────────────────────
  const past = events.filter(e => e.date <= now);
  const eventRows = past.filter(e => e.date >= since).map(e => {
    const regs = e.registrations.filter(r => r.status === "paid");
    const guests = e.guests.filter(g => g.status === "paid");
    const all = [...regs, ...guests];
    const marked = all.filter(x => x.attended !== null);
    const came = all.filter(x => x.attended === true).length;
    // Фактическая оплата участника важнее цены: скидки и исправления видны и здесь
    const revenue = e.isFree ? 0 : all.reduce((sum, x) => sum + (x.paidAmount ?? e.price), 0);
    return {
      id: e.id, title: e.title, date: e.date, category: e.category.name, groupId: e.groupId,
      registered: regs.length, guests: guests.length, seats: e.maxParticipants,
      fill: e.maxParticipants > 0 ? pct(all.length, e.maxParticipants) : null,
      marked: marked.length, came,
      attendance: marked.length ? pct(came, marked.length) : null,
      revenue, price: e.isFree ? 0 : e.price,
    };
  });
  const totalMarked = eventRows.reduce((s, r) => s + r.marked, 0);
  const totalCame = eventRows.reduce((s, r) => s + r.came, 0);
  const eventsBlock = {
    count: eventRows.length,
    upcoming: events.filter(e => e.date > now).length,
    registrations: eventRows.reduce((s, r) => s + r.registered + r.guests, 0),
    avgPerEvent: eventRows.length ? Math.round(eventRows.reduce((s, r) => s + r.registered + r.guests, 0) / eventRows.length) : 0,
    attendance: totalMarked ? pct(totalCame, totalMarked) : null,
    markedShare: pct(totalMarked, eventRows.reduce((s, r) => s + r.registered + r.guests, 0)),
    revenue: eventRows.reduce((s, r) => s + r.revenue, 0),
    byMonth: months.map(k => {
      const rows = eventRows.filter(r => monthKey(r.date) === k);
      return { key: k, label: monthLabel(k), events: rows.length, participants: rows.reduce((s, r) => s + r.registered + r.guests, 0), came: rows.reduce((s, r) => s + r.came, 0) };
    }),
    byCategory: countBy(eventRows, r => r.category).map(c => {
      const rows = eventRows.filter(r => r.category === c.label);
      const m = rows.reduce((s, r) => s + r.marked, 0);
      return { ...c, participants: rows.reduce((s, r) => s + r.registered + r.guests, 0), attendance: m ? pct(rows.reduce((s, r) => s + r.came, 0), m) : null };
    }),
    rows: eventRows,
    /** Самые активные резиденты — по подтверждённым участиям за период */
    topResidents: inClub
      .map(u => {
        const regs = u.registrations.filter(r => r.status === "paid" && r.event.date >= since && r.event.date <= now);
        return { id: u.id, name: fullName(u), events: regs.length, came: regs.filter(r => r.attended === true).length };
      })
      .filter(r => r.events > 0)
      .sort((a, b) => b.events - a.events)
      .slice(0, 10),
    /** Доля резидентов клуба, кто был хотя бы на одном мероприятии за период */
    engaged: pct(inClub.filter(u => u.registrations.some(r => r.status === "paid" && r.event.date >= since && r.event.date <= now)).length, inClub.length),
  };

  // ── Группы ─────────────────────────────────────────────────────────────────
  const userById = new Map(users.map(u => [u.id, u]));
  const groupsBlock = groups.map(g => {
    const members = g.memberships.map(m => userById.get(m.userId)).filter((u): u is NonNullable<typeof u> => !!u);
    const regs = members.flatMap(u => u.registrations.filter(r => r.status === "paid" && r.event.date >= since && r.event.date <= now));
    const marked = regs.filter(r => r.attended !== null);
    return {
      id: g.id, name: g.name, kind: g.kind,
      members: members.length,
      onboarding: members.filter(u => u.stage === "onboarding").length,
      expiring: members.filter(u => ["expiring", "expired"].includes(stateOf(u))).length,
      eventsPerMember: members.length ? Math.round((regs.length / members.length) * 10) / 10 : 0,
      attendance: marked.length ? pct(marked.filter(r => r.attended).length, marked.length) : null,
      groupEvents: eventRows.filter(r => r.groupId === g.id).length,
    };
  });
  const ungrouped = inClub.filter(u => u.memberships.length === 0).length;

  // ── Кофе, задачи, деньги ───────────────────────────────────────────────────
  const rated = coffee.filter(c => c.rating);
  const coffeeBlock = {
    total: coffee.length,
    introduced: coffee.filter(c => c.status === "introduced").length,
    declined: coffee.filter(c => c.status === "declined").length,
    proposed: coffee.filter(c => c.status === "proposed").length,
    avgRating: rated.length ? Math.round((rated.reduce((s, c) => s + (c.rating ?? 0), 0) / rated.length) * 10) / 10 : null,
    byMonth: byMonth(coffee.filter(c => c.status === "introduced"), c => c.introducedAt ?? c.createdAt),
    residentsWithCoffee: pct(inClub.filter(u => [...u.coffeeAsA, ...u.coffeeAsB].some(c => c.status === "introduced")).length, inClub.length),
  };
  const openTasks = tasks.filter(t => !t.doneAt);
  const tasksBlock = {
    open: openTasks.length,
    overdue: openTasks.filter(t => t.dueAt && t.dueAt < now).length,
    done: tasks.filter(t => t.doneAt).length,
    byAssignee: countBy(openTasks, t => (t.assignee ? `${t.assignee.firstName} ${t.assignee.lastName ?? ""}`.trim() : "Не назначен")),
  };
  // Деньги — из общей ленты поступлений (lib/revenue): те же цифры, что и во
  // вкладке «Выручка», включая мастермайнды и прочие счета
  const ledger = await buildRevenue(since, new Date(now.getTime() + 1));
  const sumOf = (src: RevenueSource) => ledger.entries.filter(e => e.source === src).reduce((s, e) => s + e.amount, 0);
  const seriesOf = (src: RevenueSource) => months.map(k => ({
    key: k, label: monthLabel(k),
    value: ledger.entries.filter(e => e.source === src && monthKey(new Date(e.date)) === k).reduce((s, e) => s + e.amount, 0),
  }));
  const money = {
    total: ledger.entries.reduce((s, e) => s + e.amount, 0),
    membership: sumOf("membership"),
    membershipByMonth: seriesOf("membership"),
    events: sumOf("events"),
    eventsByMonth: seriesOf("events"),
    mastermind: sumOf("mastermind"),
    mastermindByMonth: seriesOf("mastermind"),
    invoices: sumOf("invoices"),
    invoicesByMonth: seriesOf("invoices"),
    receivables: ledger.receivables,
  };

  return NextResponse.json({
    months: monthsBack, since,
    residents, retention, funnel, events: eventsBlock, groups: { list: groupsBlock, ungrouped }, coffee: coffeeBlock, tasks: tasksBlock, money,
    hasReasons: reasons.length > 0,
  });
}

function countBy<T>(items: T[], key: (t: T) => string): Array<{ label: string; value: number }> {
  const m = new Map<string, number>();
  for (const it of items) { const k = key(it); m.set(k, (m.get(k) ?? 0) + 1); }
  return [...m.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
}
