export interface MastermindPaymentView {
  id: string; amountMinor: number; paidAt: string; method: string; note: string; adminName: string;
}
export interface MastermindInvoiceView {
  id: string; number: string; amountMinor: number; paidMinor: number; dueAt: string | null;
  payments: MastermindPaymentView[];
}
export interface MastermindRegistrationView {
  id: string; userId: string; cancelled: boolean; attended: boolean | null; note: string;
  /** Резидент из другой группы, приглашённый на эту встречу */
  isGuest: boolean;
  user: { id: string; firstName: string; lastName: string | null; phone: string | null; username: string | null; bizField: string | null };
  invoice: MastermindInvoiceView | null;
}
export interface MastermindMeetingView {
  id: string; title: string; description: string; date: string; endDate: string | null; location: string; priceMinor: number;
  isActive: boolean; previousId: string | null;
  group: { id: string; name: string; isActive: boolean };
  registrations: MastermindRegistrationView[];
  guests: MastermindGuestView[];
}
/** Гость не из клуба */
export interface MastermindGuestView {
  id: string; firstName: string; lastName: string | null; phone: string | null; note: string; attended: boolean | null; addedBy: string;
}
export interface MastermindResidentView {
  id: string; firstName: string; lastName: string | null; username: string | null; phone: string | null; bizField: string | null;
}
export interface MastermindGroupView {
  id: string; name: string; kind: string; isActive: boolean;
  memberships: Array<{ user: { id: string; firstName: string; lastName: string | null } }>;
}
export interface MastermindData {
  meetings: MastermindMeetingView[]; groups: MastermindGroupView[]; residents: MastermindResidentView[]; canManagePayments: boolean;
}
export function mastermindStats(meetings: MastermindMeetingView[]) {
  const registrations = meetings.flatMap(m => m.registrations.filter(r => !r.cancelled));
  const outsiders = meetings.flatMap(m => m.guests ?? []);
  const invoices = registrations.flatMap(r => r.invoice ? [r.invoice] : []);
  const paidMinor = invoices.reduce((s, i) => s + i.paidMinor, 0);
  const invoicedMinor = invoices.reduce((s, i) => s + i.amountMinor, 0);
  return {
    meetings: meetings.length, participants: registrations.length,
    uniqueResidents: new Set(registrations.map(r => r.userId)).size,
    invoices: invoices.length, paidMinor, invoicedMinor, debtMinor: invoicedMinor - paidMinor,
    withoutInvoice: registrations.filter(r => !r.invoice).length,
    /** Гости: резиденты других групп и люди не из клуба */
    guests: registrations.filter(r => r.isGuest).length + outsiders.length,
    attended: registrations.filter(r => r.attended === true).length + outsiders.filter(g => g.attended === true).length,
    absent: registrations.filter(r => r.attended === false).length + outsiders.filter(g => g.attended === false).length,
    unmarked: registrations.filter(r => r.attended === null).length + outsiders.filter(g => g.attended === null).length,
  };
}
const MSK = "Europe/Moscow";
const dayMonth = (d: Date) => d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", timeZone: MSK });
const fullDay = (d: Date) => d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: MSK });
const clock = (d: Date) => d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: MSK });

/**
 * Когда идёт встреча, по МСК: «01.10.2026, 19:00», «01.10.2026, 10:00–18:00»
 * или «01.10, 06:00 — 03.10.2026, 18:00» для выезда на несколько дней
 */
export function formatPeriod(start: string | Date, end?: string | Date | null): string {
  const s = new Date(start);
  if (!end) return `${fullDay(s)}, ${clock(s)}`;
  const e = new Date(end);
  if (fullDay(s) === fullDay(e)) return `${fullDay(s)}, ${clock(s)}–${clock(e)}`;
  return `${dayMonth(s)}, ${clock(s)} — ${fullDay(e)}, ${clock(e)}`;
}

/** Момент, после которого встреча прошла: конец, а без него — начало */
export const meetingEnd = (m: { date: string; endDate: string | null }) => new Date(m.endDate ?? m.date);

/** Встреча идёт прямо сейчас — только у тех, где указан конец */
export const isOngoing = (m: { date: string; endDate: string | null }, now = new Date()) =>
  !!m.endDate && new Date(m.date) <= now && now < new Date(m.endDate);

export const mastermindMoney = (minor: number) => (minor / 100).toLocaleString("ru-RU", { maximumFractionDigits: 2 }) + " ₽";
