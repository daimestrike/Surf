import { z } from "zod";

export class FinanceError extends Error {
  constructor(message: string, public status = 400) { super(message); this.name = "FinanceError"; }
}

export const MAX_MINOR = 2_000_000_000;
export const minorSchema = z.number().int().min(0).max(MAX_MINOR);

/** Decimal strings are converted without floating point rounding. */
export function toMinor(value: unknown): number {
  if (typeof value !== "string" && typeof value !== "number") throw new FinanceError("Некорректная сумма");
  const clean = String(value).trim().replace(/\s/g, "").replace(",", ".");
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(clean);
  if (!m) throw new FinanceError("Укажите сумму с точностью до копейки");
  const minor = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(minor) || minor > MAX_MINOR) throw new FinanceError("Сумма превышает 20 000 000 ₽");
  return minor;
}

export function paymentState(amountMinor: number, bankPaidMinor: number, oneCPaidMinor: number | null, refundedMinor = 0) {
  // Both systems describe the same payments. Never sum two mirrors.
  const bankNetMinor = Math.max(0, bankPaidMinor - refundedMinor);
  const paidMinor = Math.max(bankNetMinor, oneCPaidMinor ?? 0);
  const status = paidMinor === 0 ? "unpaid" : paidMinor < amountMinor ? "partial" : paidMinor === amountMinor ? "paid" : "overpaid";
  return { paidMinor, status, debtMinor: Math.max(0, amountMinor - paidMinor),
    discrepancy: oneCPaidMinor !== null && bankPaidMinor > 0 && bankNetMinor !== oneCPaidMinor };
}

export function financeDate(value: string): Date {
  const datePart = /^(\d{4}-\d{2}-\d{2})(?:T|$)/.exec(value)?.[1];
  if (!datePart) throw new FinanceError("Некорректная дата во внешней системе");
  dateRange(datePart, datePart);
  const time = /T(\d{2}):(\d{2}):(\d{2})/.exec(value);
  if (time && (+time[1] > 23 || +time[2] > 59 || +time[3] > 59)) throw new FinanceError("Некорректное время во внешней системе");
  // Bank and 1C timestamps without offsets are in Moscow time, not host time.
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00+03:00`
    : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value) ? `${value}+03:00` : value);
  if (!Number.isFinite(date.getTime())) throw new FinanceError("Некорректная дата во внешней системе");
  return date;
}

export function moscowDate(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

export function dateRange(from: string, until: string): string[] {
  const valid = (s: string) => { try { return /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s; } catch { return false; } };
  if (!valid(from) || !valid(until)) throw new FinanceError("Период должен содержать даты ГГГГ-ММ-ДД");
  const a = Date.parse(`${from}T00:00:00Z`), b = Date.parse(`${until}T00:00:00Z`);
  if (a > b || b - a > 30 * 86400_000) throw new FinanceError("Период сверки — от 1 до 31 дня");
  const result: string[] = [];
  for (let d = a; d <= b; d += 86400_000) result.push(new Date(d).toISOString().slice(0, 10));
  return result;
}

const optionalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s => {
  try { return new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s; } catch { return false; }
}).optional();

export const createInvoiceSchema = z.object({
  userId: z.string().min(1), description: z.string().trim().min(1).max(1000),
  amount: z.union([z.string(), z.number()]), dueDate: optionalDate,
  tariffId: z.string().optional(), membershipMonths: z.number().int().min(0).max(60).default(0),
  autoExtendMembership: z.boolean().default(false),
}).strict().refine(v => !v.autoExtendMembership || v.membershipMonths > 0, "Укажите срок членства для автоматического продления");

export const oneCSnapshotSchema = z.object({
  id: z.string().uuid(), number: z.string().min(1), localId: z.string().nullable(),
  amountMinor: minorSchema, paidMinor: minorSchema, refundMinor: minorSchema.default(0),
  issuedAt: z.string(), dueAt: z.string().nullable(), dueKnown: z.boolean().default(true), archived: z.boolean(), archiveReason: z.string().nullable(),
  payerName: z.string(), payerInn: z.string().nullable(), description: z.string(),
});
export type OneCSnapshot = z.infer<typeof oneCSnapshotSchema>;

export const transactionSchema = z.object({
  externalId: z.string().min(1), accountNumber: z.string().regex(/^\d{20}$/),
  amountMinor: minorSchema.positive(), bookedAt: z.string(),
  payerName: z.string(), payerInn: z.string().nullable(), purpose: z.string(),
});
export type IncomingTransaction = z.infer<typeof transactionSchema>;

export function purposeReferences(purpose: string, numbers: string[]): string[] {
  // Boundary checks prevent matching invoice 12 inside 312, a date or an INN.
  const compact = purpose.toUpperCase();
  return numbers.filter(n => {
    const escaped = n.toUpperCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])(${escaped})(?=$|[^\\p{L}\\p{N}])`, "gu");
    for (const match of compact.matchAll(pattern)) {
      const start = match.index! + match[1].length, end = start + match[2].length;
      if (/^\d+$/.test(n) && (/\d[./:\-]$/.test(compact.slice(0, start)) || /^[./:\-]\d/.test(compact.slice(end)))) continue;
      return true;
    }
    return false;
  });
}
