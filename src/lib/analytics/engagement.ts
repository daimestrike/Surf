import { phoneDigits } from "../invite";
import { membershipState } from "../membership";
import { mskParts } from "../msk";

export const ACTIONS = {
  message: "Входящие сообщения", eventRegistration: "Записи на мероприятия", eventAttendance: "Посещения мероприятий",
  mastermindRegistration: "Записи на мастермайнды", mastermindAttendance: "Посещения мастермайндов",
  survey: "Ответы на опросы", coffee: "Отправленные знакомства в кофе",
} as const;
export type ActionKind = keyof typeof ACTIONS;
export interface AnalyticsUser {
  id: string; telegramId: string | null; phoneDigits: string | null; isStaff: boolean; isDuplicate: boolean;
  stage: string; status: string; paidUntil: Date | null; createdAt: Date;
}
export interface AnalyticsLead {
  id: string; userId: string | null; telegramId: string; phoneDigits: string | null; createdAt: Date; status: string;
}
export interface AnalyticsGuest { id: string; phoneDigits: string | null; createdAt: Date }
export interface Activity { kind: ActionKind; at: Date; ref: string; userId?: string | null; telegramId?: string | null; guestId?: string }
export interface MembershipPayment { at: Date; userId?: string | null; leadId?: string | null }
export interface Rate { numerator: number; denominator: number; percent: number | null }
export const rate = (numerator: number, denominator: number): Rate => ({ numerator, denominator, percent: denominator ? Math.round(numerator / denominator * 1000) / 10 : null });
const day = (d: Date) => { const p = mskParts(d); return `${p.year}-${p.month + 1}-${p.day}`; };
const month = (d: Date) => { const p = mskParts(d); return `${p.year}-${String(p.month + 1).padStart(2, "0")}`; };

/** Чистый расчёт: ни запросов, ни предположений о посещении по одной записи. */
export function calculateEngagement(input: {
  users: AnalyticsUser[]; leads: AnalyticsLead[]; guests: AnalyticsGuest[]; activities: Activity[]; payments: MembershipPayment[];
  contacts?: Array<{ telegramId: string; userId: string | null; seenAt: Date }>;
  from: Date; to: Date; monthKeys: string[];
  quality?: { unmarked: number; confirmedSeats: number; coffeeWithoutDate: number; paidLeadsWithoutDate: number };
}) {
  const { from, to } = input;
  const inPeriod = (d: Date) => d >= from && d <= to;
  type Person = { key: string; user?: AnalyticsUser; firstSeen: Date; leads: AnalyticsLead[]; anonymous: boolean; firstPayment?: Date };
  const people = new Map<string, Person>();
  const byUser = new Map<string, string>();
  const byTelegram = new Map<string, string>();
  const byPhone = new Map<string, Set<string>>();
  const byLead = new Map<string, string>();
  const byGuest = new Map<string, string>();
  const excludedUser = new Set(input.users.filter(u => u.isStaff || u.isDuplicate).map(u => u.id));
  const excludedTelegram = new Set(input.users.filter(u => u.isStaff || u.isDuplicate).flatMap(u => u.telegramId ? [u.telegramId] : []));
  const excludedPhones = new Set(input.users.filter(u => u.isStaff || u.isDuplicate).flatMap(u => phoneDigits(u.phoneDigits) ? [phoneDigits(u.phoneDigits)!] : []));
  const add = (key: string, at: Date, user?: AnalyticsUser, anonymous = false) => {
    if (!people.has(key)) people.set(key, { key, firstSeen: at, user, leads: [], anonymous });
    const p = people.get(key)!;
    if (at < p.firstSeen) p.firstSeen = at;
    return p;
  };
  const phoneIndex = (raw: string | null, key: string) => {
    const phone = phoneDigits(raw); if (!phone) return;
    if (!byPhone.has(phone)) byPhone.set(phone, new Set());
    byPhone.get(phone)!.add(key);
  };
  const uniquePhone = (raw: string | null) => {
    const keys = byPhone.get(phoneDigits(raw) ?? "");
    return keys?.size === 1 ? [...keys][0] : undefined;
  };
  for (const u of input.users) {
    if (excludedUser.has(u.id) || u.createdAt > to) continue;
    const key = `u:${u.id}`;
    add(key, u.createdAt, u); byUser.set(u.id, key);
    if (u.telegramId) byTelegram.set(u.telegramId, key);
    phoneIndex(u.phoneDigits, key);
  }
  // Сначала индексируем Telegram всех лидов. Одинаковый Telegram в разных ботах — один человек.
  for (const l of [...input.leads].sort((a, b) => +a.createdAt - +b.createdAt)) {
    if (l.createdAt > to || l.userId && excludedUser.has(l.userId) || excludedTelegram.has(l.telegramId)) continue;
    const key = (l.userId ? byUser.get(l.userId) : undefined) ?? byTelegram.get(l.telegramId) ?? `tg:${l.telegramId}`;
    add(key, l.createdAt).leads.push(l); byLead.set(l.id, key); byTelegram.set(l.telegramId, key);
    phoneIndex(l.phoneDigits, key);
  }
  for (const contact of input.contacts ?? []) {
    if (contact.seenAt > to || excludedTelegram.has(contact.telegramId) || contact.userId && excludedUser.has(contact.userId)) continue;
    const key = (contact.userId ? byUser.get(contact.userId) : undefined) ?? byTelegram.get(contact.telegramId) ?? `tg:${contact.telegramId}`;
    add(key, contact.seenAt); byTelegram.set(contact.telegramId, key);
  }
  let unidentifiedGuests = 0, ambiguousGuests = 0;
  for (const g of input.guests) {
    if (g.createdAt > to) continue;
    const phone = phoneDigits(g.phoneDigits);
    if (phone && excludedPhones.has(phone) && !byPhone.has(phone)) continue;
    const keys = phone ? byPhone.get(phone) : undefined;
    if (keys && keys.size > 1) ambiguousGuests++;
    const linked = uniquePhone(g.phoneDigits);
    const key = linked ?? (phone && !keys?.size ? `phone:${phone}` : `guest:${g.id}`);
    const anonymous = !phone || !!keys && keys.size > 1;
    if (anonymous) unidentifiedGuests++;
    add(key, g.createdAt, undefined, anonymous); byGuest.set(g.id, key);
    // Не объединяем двух людей только по имени; неоднозначный телефон также не склеивает карточки.
    if (phone && !anonymous) phoneIndex(phone, key);
  }
  for (const payment of input.payments) {
    if (payment.at > to) continue;
    const key = payment.userId ? byUser.get(payment.userId) : payment.leadId ? byLead.get(payment.leadId) : undefined;
    const p = key ? people.get(key) : undefined;
    if (p && (!p.firstPayment || payment.at < p.firstPayment)) p.firstPayment = payment.at;
  }
  const activityByPerson = new Map<string, Activity[]>();
  const seen = new Set<string>();
  for (const activity of input.activities) {
    if (!inPeriod(activity.at) || activity.userId && excludedUser.has(activity.userId)) continue;
    let key = activity.userId ? byUser.get(activity.userId) : activity.guestId ? byGuest.get(activity.guestId) : activity.telegramId ? byTelegram.get(activity.telegramId) : undefined;
    if (!key && activity.telegramId && !excludedTelegram.has(activity.telegramId)) {
      key = `tg:${activity.telegramId}`; add(key, activity.at); byTelegram.set(activity.telegramId, key);
    }
    if (!key || !people.has(key) || people.get(key)!.anonymous) continue;
    const dedup = `${key}:${activity.kind}:${activity.ref}`;
    if (seen.has(dedup)) continue;
    seen.add(dedup);
    if (!activityByPerson.has(key)) activityByPerson.set(key, []);
    activityByPerson.get(key)!.push(activity);
  }
  const list = [...people.values()].filter(p => !p.anonymous);
  const resident = (p: Person) => !!p.user && p.user.stage !== "left" && ["active", "expiring"].includes(membershipState(p.user.paidUntil, to));
  const summarize = (key: string, label: string, cohort: Person[]) => {
    const engaged = cohort.filter(p => activityByPerson.has(p.key));
    const byAction = Object.fromEntries(Object.keys(ACTIONS).map(k => [k, cohort.filter(p => activityByPerson.get(p.key)?.some(a => a.kind === k)).length])) as Record<ActionKind, number>;
    const repeat = engaged.filter(p => new Set(activityByPerson.get(p.key)!.map(a => day(a.at))).size >= 2).length;
    const attended = engaged.filter(p => activityByPerson.get(p.key)!.some(a => a.kind === "eventAttendance" || a.kind === "mastermindAttendance")).length;
    return { key, label, total: cohort.length, engaged: engaged.length, engagement: rate(engaged.length, cohort.length), repeat: rate(repeat, engaged.length), attended, attendance: rate(attended, engaged.length), byAction };
  };
  const segments = [summarize("all", "Все люди", list), summarize("residents", "Резиденты с оплаченным членством", list.filter(resident)), summarize("nonresidents", "Нерезиденты", list.filter(p => !resident(p)))];
  const firstEngagement = (p: Person) => {
    const actions = activityByPerson.get(p.key); return actions?.length ? new Date(Math.min(...actions.map(a => +a.at))) : null;
  };
  const alreadyPaid: Person[] = [], unknownHistory: Person[] = [], conversionCohort: Person[] = [];
  for (const p of list.filter(p => activityByPerson.has(p.key))) {
    const first = firstEngagement(p)!;
    if (p.firstPayment && p.firstPayment <= first) alreadyPaid.push(p);
    else if (!p.firstPayment && (p.user?.paidUntil || p.user?.stage === "left" || p.leads.some(l => l.status === "paid"))) unknownHistory.push(p);
    else conversionCohort.push(p);
  }
  const converted = conversionCohort.filter(p => p.firstPayment && p.firstPayment > firstEngagement(p)! && inPeriod(p.firstPayment));
  const cohortLeads = list.filter(p => p.leads.length && inPeriod(new Date(Math.min(...p.leads.map(l => +l.createdAt)))));
  const convertedLeads = cohortLeads.filter(p => p.firstPayment && p.firstPayment >= new Date(Math.min(...p.leads.map(l => +l.createdAt))) && inPeriod(p.firstPayment));
  const missingLeadPayments = cohortLeads.filter(p => !p.firstPayment && p.leads.some(l => l.status === "paid")).length;
  const byAction = (Object.keys(ACTIONS) as ActionKind[]).map(key => ({ key, label: ACTIONS[key], people: segments[0].byAction[key], actions: [...activityByPerson.values()].flat().filter(a => a.kind === key).length, share: rate(segments[0].byAction[key], segments[0].engaged) }));
  const byMonth = input.monthKeys.map(key => {
    const active = list.filter(p => activityByPerson.get(p.key)?.some(a => month(a.at) === key));
    return { key, all: active.length, residents: active.filter(resident).length, nonresidents: active.filter(p => !resident(p)).length };
  });
  const buckets = [
    { key: "expired", label: "Срок членства истёк", test: (p: Person) => !!p.user && p.user.stage !== "left" && membershipState(p.user.paidUntil, to) === "expired" },
    { key: "former", label: "Вышли из клуба", test: (p: Person) => p.user?.stage === "left" },
    { key: "noMembership", label: "Карточки без оплаченного срока", test: (p: Person) => !!p.user && p.user.stage !== "left" && !p.user.paidUntil },
    { key: "leads", label: "Заявки без карточки резидента", test: (p: Person) => !p.user && p.leads.length > 0 },
    { key: "guests", label: "Внешние контакты и гости без заявки", test: (p: Person) => !p.user && !p.leads.length },
  ].map(b => summarize(b.key, b.label, list.filter(p => !resident(p) && b.test(p))));
  return {
    period: { from: from.toISOString(), to: to.toISOString(), timezone: "Europe/Moscow" },
    segments, nonresidentGroups: buckets, byAction, byMonth,
    conversion: { engagedToMembership: rate(converted.length, conversionCohort.length), leadsToMembership: rate(convertedLeads.length, cohortLeads.length), alreadyPaid: alreadyPaid.length, unknownHistory: unknownHistory.length, leadPaymentsWithoutDate: missingLeadPayments, avgDaysToMembership: converted.length ? Math.round(converted.reduce((n, p) => n + (+p.firstPayment! - +firstEngagement(p)!) / 86400000, 0) / converted.length * 10) / 10 : null },
    quality: { excludedStaff: input.users.filter(u => u.isStaff).length, excludedDuplicates: input.users.filter(u => u.isDuplicate && !u.isStaff).length, unidentifiedGuests, ambiguousGuests, ...input.quality },
  };
}
export type EngagementReport = ReturnType<typeof calculateEngagement>;
