import { prisma } from "../prisma";
import { calculateEngagement, type Activity, type MembershipPayment } from "./engagement";

export async function loadEngagement(from: Date, to: Date, monthKeys: string[], scope: "all" | "events" = "all") {
  const period = { gte: from, lte: to };
  const [users, leads, registrations, guests, mastermind, messages, answers, coffee, membership, paidStages, contacts] = await Promise.all([
    prisma.user.findMany({ select: { id: true, telegramId: true, phoneDigits: true, isStaff: true, isDuplicate: true, stage: true, status: true, paidUntil: true, createdAt: true } }),
    prisma.lead.findMany({ select: { id: true, userId: true, telegramId: true, phoneDigits: true, createdAt: true, status: true } }),
    prisma.eventRegistration.findMany({ where: { status: { in: ["paid", "pending"] }, OR: [{ createdAt: period }, { event: { date: period } }] }, select: { id: true, userId: true, status: true, attended: true, walkIn: true, createdAt: true, event: { select: { date: true } } } }),
    prisma.eventGuest.findMany({ where: { createdAt: { lte: to } }, select: { id: true, phoneDigits: true, createdAt: true, status: true, attended: true, walkIn: true, event: { select: { date: true } } } }),
    scope === "all" ? prisma.mastermindRegistration.findMany({ where: { cancelled: false, OR: [{ createdAt: period }, { meeting: { date: period } }] }, select: { id: true, userId: true, attended: true, createdAt: true, meeting: { select: { date: true } } } }) : Promise.resolve([]),
    scope === "all" ? prisma.dialogMessage.findMany({ where: { createdAt: period, fromBot: false, fromAdmin: false }, select: { id: true, createdAt: true, dialog: { select: { userId: true } } } }) : Promise.resolve([]),
    scope === "all" ? prisma.surveyAnswer.findMany({ where: { createdAt: period }, select: { id: true, createdAt: true, response: { select: { userId: true, telegramId: true } } } }) : Promise.resolve([]),
    scope === "all" ? prisma.coffeeMatch.findMany({ where: { status: "introduced", OR: [{ introducedAt: period }, { introducedAt: null }] }, select: { id: true, aUserId: true, bUserId: true, introducedAt: true } }) : Promise.resolve([]),
    prisma.membershipLog.findMany({ where: { amount: { gt: 0 }, createdAt: { lte: to } }, select: { userId: true, createdAt: true } }),
    prisma.stageLog.findMany({ where: { to: "paid", leadId: { not: null }, createdAt: { lte: to } }, select: { leadId: true, createdAt: true } }),
    scope === "all" ? prisma.groupMember.findMany({ where: { isBot: false }, select: { userId: true, telegramId: true, seenAt: true } }) : Promise.resolve([]),
  ]);
  const activities: Activity[] = [];
  let confirmedSeats = 0, unmarked = 0;
  // Пришёл без записи — посещение есть, а записи не было: «записью» не считаем,
  // и в подтверждённые места (основу полноты отметок) он не идёт
  for (const r of registrations) {
    if (!r.walkIn) activities.push({ kind: "eventRegistration", ref: r.id, at: r.createdAt, userId: r.userId });
    if (!r.walkIn && r.status === "paid" && r.event.date >= from && r.event.date <= to) { confirmedSeats++; if (r.attended === null) unmarked++; }
    if (r.status === "paid" && r.attended === true) activities.push({ kind: "eventAttendance", ref: r.id, at: r.event.date, userId: r.userId });
  }
  for (const g of guests) {
    if (!["pending", "paid"].includes(g.status)) continue;
    if (!g.walkIn) activities.push({ kind: "eventRegistration", ref: g.id, at: g.createdAt, guestId: g.id });
    if (!g.walkIn && g.status === "paid" && g.event.date >= from && g.event.date <= to) { confirmedSeats++; if (g.attended === null) unmarked++; }
    if (g.status === "paid" && g.attended === true) activities.push({ kind: "eventAttendance", ref: g.id, at: g.event.date, guestId: g.id });
  }
  for (const r of mastermind) {
    activities.push({ kind: "mastermindRegistration", ref: r.id, at: r.createdAt, userId: r.userId });
    if (r.meeting.date >= from && r.meeting.date <= to) { confirmedSeats++; if (r.attended === null) unmarked++; }
    if (r.attended === true) activities.push({ kind: "mastermindAttendance", ref: r.id, at: r.meeting.date, userId: r.userId });
  }
  for (const m of messages) activities.push({ kind: "message", ref: m.id, at: m.createdAt, userId: m.dialog.userId });
  for (const a of answers) activities.push({ kind: "survey", ref: a.id, at: a.createdAt, userId: a.response.userId, telegramId: a.response.telegramId });
  for (const c of coffee) if (c.introducedAt) for (const userId of [c.aUserId, c.bUserId]) activities.push({ kind: "coffee", ref: c.id, at: c.introducedAt, userId });
  const payments: MembershipPayment[] = [...membership.map(m => ({ userId: m.userId, at: m.createdAt })), ...paidStages.map(s => ({ leadId: s.leadId, at: s.createdAt }))];
  const paidLeadIds = new Set(paidStages.map(s => s.leadId));
  return calculateEngagement({ users, leads, guests, contacts, activities, payments, from, to, monthKeys, quality: { unmarked, confirmedSeats, coffeeWithoutDate: coffee.filter(c => !c.introducedAt).length, paidLeadsWithoutDate: leads.filter(l => l.status === "paid" && !paidLeadIds.has(l.id)).length } });
}
