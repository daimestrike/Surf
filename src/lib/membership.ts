/**
 * Членство со сроком.
 *
 * Раньше `status: "active"` был вечным: оплата и её окончание нигде не жили, и
 * узнать, у кого членство заканчивается на этой неделе, было нельзя. Теперь у
 * резидента есть `paidUntil` — момент, до которого клуб оплачен.
 *
 * Дата хранится концом дня по МСК: членство «до 1 марта» действует весь первый
 * день марта, а не истекает в полночь на него. Все сравнения — по календарным
 * дням МСК, а не по разнице в миллисекундах: иначе «истекает завтра» в 23:50
 * превращалось бы в «истекает сегодня».
 */

import { mskParts, mskToUtc } from "./msk";

/** За сколько дней до конца членство считается «истекающим» */
export const EXPIRING_SOON_DAYS = 14;

export type MembershipState = "none" | "active" | "expiring" | "expired";

/** Номер календарного дня по МСК — чтобы вычитать даты без учёта времени суток */
function mskDayNumber(d: Date): number {
  const p = mskParts(d);
  return Math.floor(Date.UTC(p.year, p.month, p.day) / 86_400_000);
}

/** Конец дня по МСК — момент, которым заканчивается оплаченный период */
export function endOfMskDay(year: number, month: number, day: number): Date {
  return mskToUtc(year, month, day, 23, 59);
}

/**
 * Сколько дней членства осталось. 0 — последний день, отрицательное — просрочено.
 */
export function daysLeft(paidUntil: Date | string, now: Date = new Date()): number {
  return mskDayNumber(new Date(paidUntil)) - mskDayNumber(now);
}

/** Состояние членства резидента */
export function membershipState(paidUntil: Date | string | null | undefined, now: Date = new Date()): MembershipState {
  if (!paidUntil) return "none";
  const left = daysLeft(paidUntil, now);
  if (left < 0) return "expired";
  if (left <= EXPIRING_SOON_DAYS) return "expiring";
  return "active";
}

/** «5 дней», «1 день», «22 дня» */
export function plural(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return many;
  if (last > 1 && last < 5) return few;
  if (last === 1) return one;
  return many;
}

export function days(n: number): string {
  return `${Math.abs(n)} ${plural(n, "день", "дня", "дней")}`;
}

export function months(n: number): string {
  return `${n} ${plural(n, "месяц", "месяца", "месяцев")}`;
}

/** Дата членства для человека: «01.03.2027» */
export function formatUntil(paidUntil: Date | string): string {
  return new Date(paidUntil).toLocaleDateString("ru-RU", {
    day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Moscow",
  });
}

/** Короткая подпись о состоянии членства — одинаковая в панели и в уведомлениях */
export function membershipLabel(paidUntil: Date | string | null | undefined, now: Date = new Date()): string {
  if (!paidUntil) return "Членство не заведено";
  const left = daysLeft(paidUntil, now);
  if (left < 0) return `Просрочено на ${days(left)}`;
  if (left === 0) return "Истекает сегодня";
  if (left === 1) return "Истекает завтра";
  if (left <= EXPIRING_SOON_DAYS) return `Истекает через ${days(left)}`;
  return `Оплачено до ${formatUntil(paidUntil)}`;
}

/**
 * Прибавляет месяцы, не перескакивая через месяц: 31 января + 1 месяц — это
 * 28 (или 29) февраля, а не 3 марта, как посчитал бы Date.setMonth.
 */
export function addMonths(from: Date, count: number): Date {
  const p = mskParts(from);
  const target = p.month + count;
  const year = p.year + Math.floor(target / 12);
  const month = ((target % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return endOfMskDay(year, month, Math.min(p.day, lastDay));
}

/**
 * От какой даты считать продление.
 *
 * Действующее членство продлевается от своего конца — человек не теряет
 * оплаченные дни. Просроченное или отсутствующее — от сегодняшнего дня.
 */
export function extensionBase(paidUntil: Date | string | null | undefined, now: Date = new Date()): Date {
  if (!paidUntil) return now;
  const until = new Date(paidUntil);
  return until.getTime() > now.getTime() ? until : now;
}

/** Дата окончания после продления на `count` месяцев */
export function extendedUntil(paidUntil: Date | string | null | undefined, count: number, now: Date = new Date()): Date {
  return addMonths(extensionBase(paidUntil, now), count);
}

/**
 * Строка из <input type="date"> ("2027-03-01") → конец этого дня по МСК.
 * Пустая строка — членство снимают.
 */
export function parseUntilInput(s: unknown): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? "").trim());
  if (!m) return null;
  return endOfMskDay(+m[1], +m[2] - 1, +m[3]);
}

/** Обратно — значение для <input type="date"> */
export function toUntilInput(d: Date | string | null | undefined): string {
  if (!d) return "";
  const p = mskParts(new Date(d));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${p.year}-${pad(p.month + 1)}-${pad(p.day)}`;
}
