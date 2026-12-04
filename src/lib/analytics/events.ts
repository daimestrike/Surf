import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { mskParts } from "../msk";
import { pastEnd, type AnalyticsPeriod } from "../analytics-period";
import { loadEngagement } from "./load-engagement";

export const EVENT_ANALYTICS_SELECT = Prisma.validator<Prisma.EventSelect>()({
  id: true, title: true, date: true, isActive: true, price: true, isFree: true, maxParticipants: true, groupId: true, archiveKey: true, walkIns: true,
  category: { select: { name: true } },
  registrations: { select: { status: true, attended: true, userId: true, paidAmount: true, walkIn: true } },
  guests: { select: { status: true, attended: true, paidAmount: true, walkIn: true } },
});
type EventRecord = Prisma.EventGetPayload<{ select: typeof EVENT_ANALYTICS_SELECT }>;
const pct = (n: number, d: number) => d ? Math.round(n / d * 100) : 0;
const monthKey = (d: Date) => { const p = mskParts(d); return `${p.year}-${String(p.month + 1).padStart(2, "0")}`; };
const monthLabel = (key: string) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString("ru-RU", { month: "short", year: "2-digit", timeZone: "UTC" });

export function eventAnalytics(events: EventRecord[], from: Date, to: Date, months: string[]) {
  const rows = events.filter(e => e.date >= from && e.date <= to).map(e => {
    // Пришедшие без записи — отдельно: в места и явку записавшихся они не идут
    const regs = e.registrations.filter(r => r.status === "paid" && !r.walkIn);
    const guests = e.guests.filter(g => g.status === "paid" && !g.walkIn);
    const walkInNamed = [...e.registrations, ...e.guests].filter(r => r.status === "paid" && r.walkIn);
    // Из таблицы 2025 года: «пришёл» там у всех из списка записи — в явку не идёт
    const archived = !!e.archiveKey;
    const all = [...regs, ...guests], marked = archived ? [] : all.filter(r => r.attended !== null);
    const came = all.filter(r => r.attended === true).length;
    return {
      id: e.id, title: e.title, date: e.date, category: e.category.name, groupId: e.groupId, archived,
      registered: regs.length, guests: guests.length, pending: [...e.registrations, ...e.guests].filter(r => r.status === "pending").length,
      seats: e.maxParticipants, fill: e.maxParticipants ? pct(all.length, e.maxParticipants) : null,
      marked: marked.length, came, attendance: marked.length ? pct(came, marked.length) : null,
      // Без записи: поимённые и счётчик «ещё без имени»
      walkIns: walkInNamed.length + (e.walkIns ?? 0), walkInsNamed: walkInNamed.length,
      // «Пришли» среди отмеченных — для явки; у архивных отмеченных нет
      cameMarked: archived ? 0 : came,
      // Поимённые без записи — тоже участники: их суммы (или цена) идут в учётную выручку
      revenue: e.isFree ? 0 : [...all, ...walkInNamed].reduce((n, r) => n + (r.paidAmount ?? e.price), 0), price: e.isFree ? 0 : e.price,
    };
  });
  const registrations = rows.reduce((n, r) => n + r.registered + r.guests, 0);
  const marked = rows.reduce((n, r) => n + r.marked, 0), came = rows.reduce((n, r) => n + r.came, 0);
  const cameMarked = rows.reduce((n, r) => n + r.cameMarked, 0);
  return {
    count: rows.length, upcoming: events.filter(e => e.isActive && e.date > to).length,
    registrations, pendingRegistrations: rows.reduce((n, r) => n + r.pending, 0),
    avgPerEvent: rows.length ? Math.round(registrations / rows.length * 10) / 10 : 0,
    attendance: marked ? pct(cameMarked, marked) : null,
    markedShare: pct(marked, rows.filter(r => !r.archived).reduce((n, r) => n + r.registered + r.guests, 0)), marked, came,
    walkIns: rows.reduce((n, r) => n + r.walkIns, 0), walkInsNamed: rows.reduce((n, r) => n + r.walkInsNamed, 0),
    revenue: rows.reduce((n, r) => n + r.revenue, 0), rows,
    byMonth: months.map(key => {
      const group = rows.filter(r => monthKey(r.date) === key);
      return { key, label: monthLabel(key), events: group.length, participants: group.reduce((n, r) => n + r.registered + r.guests, 0), came: group.reduce((n, r) => n + r.came, 0), walkIns: group.reduce((n, r) => n + r.walkIns, 0) };
    }),
    byCategory: [...new Set(rows.map(r => r.category))].map(label => {
      const group = rows.filter(r => r.category === label), m = group.reduce((n, r) => n + r.marked, 0);
      return { label, value: group.length, participants: group.reduce((n, r) => n + r.registered + r.guests, 0), attendance: m ? pct(group.reduce((n, r) => n + r.cameMarked, 0), m) : null };
    }).sort((a, b) => b.value - a.value),
  };
}

/** Аналитика мероприятий за период: последние N месяцев или свои даты «с … по …» */
export async function loadEventAnalytics(period: AnalyticsPeriod, now = new Date()) {
  const { since: from, months } = period;
  const end = pastEnd(period, now);
  const [events, engagement] = await Promise.all([
    prisma.event.findMany({ select: EVENT_ANALYTICS_SELECT, orderBy: { date: "desc" } }),
    loadEngagement(from, end, months, "events"),
  ]);
  // Только мероприятия: не возвращаем общую выручку, переписку, опросы и воронку продаж.
  return {
    range: { from: period.from, to: period.to, custom: period.custom }, period: engagement.period, ...eventAnalytics(events, from, end, months),
    // «Будущие» — от сегодняшнего дня, даже если выбран прошлый отрезок
    upcoming: events.filter(e => e.isActive && e.date > now).length,
    people: { segments: engagement.segments, byMonth: engagement.byMonth, byAction: engagement.byAction.filter(a => a.key === "eventRegistration" || a.key === "eventAttendance"), nonresidentGroups: engagement.nonresidentGroups },
    conversion: { rate: engagement.conversion.engagedToMembership, alreadyPaid: engagement.conversion.alreadyPaid, unknownHistory: engagement.conversion.unknownHistory, avgDays: engagement.conversion.avgDaysToMembership },
    quality: { unidentifiedGuests: engagement.quality.unidentifiedGuests, ambiguousGuests: engagement.quality.ambiguousGuests, excludedStaff: engagement.quality.excludedStaff, excludedDuplicates: engagement.quality.excludedDuplicates },
  };
}
export type EventAnalyticsReport = Awaited<ReturnType<typeof loadEventAnalytics>>;
export type EventAnalyticsData = Omit<EventAnalyticsReport, "rows"> & { rows: Array<Omit<EventAnalyticsReport["rows"][number], "date"> & { date: string }> };
