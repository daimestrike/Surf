export interface MastermindPaymentView {
  id: string; amountMinor: number; paidAt: string; method: string; note: string; adminName: string;
}
export interface MastermindInvoiceView {
  id: string; number: string; amountMinor: number; paidMinor: number; dueAt: string | null;
  payments: MastermindPaymentView[];
}
export interface MastermindRegistrationView {
  id: string; userId: string; cancelled: boolean; attended: boolean | null; note: string;
  user: { id: string; firstName: string; lastName: string | null; phone: string | null; username: string | null; bizField: string | null };
  invoice: MastermindInvoiceView | null;
}
export interface MastermindMeetingView {
  id: string; title: string; description: string; date: string; location: string; priceMinor: number;
  isActive: boolean; previousId: string | null;
  group: { id: string; name: string; isActive: boolean };
  registrations: MastermindRegistrationView[];
}
export interface MastermindGroupView {
  id: string; name: string; kind: string; isActive: boolean;
  memberships: Array<{ user: { id: string; firstName: string; lastName: string | null } }>;
}
export interface MastermindData {
  meetings: MastermindMeetingView[]; groups: MastermindGroupView[]; canManagePayments: boolean;
}
export function mastermindStats(meetings: MastermindMeetingView[]) {
  const registrations = meetings.flatMap(m => m.registrations.filter(r => !r.cancelled));
  const invoices = registrations.flatMap(r => r.invoice ? [r.invoice] : []);
  const paidMinor = invoices.reduce((s, i) => s + i.paidMinor, 0);
  const invoicedMinor = invoices.reduce((s, i) => s + i.amountMinor, 0);
  return {
    meetings: meetings.length, participants: registrations.length,
    uniqueResidents: new Set(registrations.map(r => r.userId)).size,
    invoices: invoices.length, paidMinor, invoicedMinor, debtMinor: invoicedMinor - paidMinor,
    withoutInvoice: registrations.filter(r => !r.invoice).length,
    attended: registrations.filter(r => r.attended === true).length,
    absent: registrations.filter(r => r.attended === false).length,
    unmarked: registrations.filter(r => r.attended === null).length,
  };
}
export const mastermindMoney = (minor: number) => (minor / 100).toLocaleString("ru-RU", { maximumFractionDigits: 2 }) + " ₽";
