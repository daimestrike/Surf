import { mskParts, mskToUtc } from "./msk";

/**
 * Период аналитики: последние N месяцев или любые даты «с … по …».
 *
 * since — начало первого дня, until — начало дня после последнего (по МСК,
 * полуинтервал). months — календарные месяцы периода для графиков.
 */
export interface AnalyticsPeriod {
  since: Date;
  until: Date;
  months: string[];
  /** Дни периода для подписи и формы: ГГГГ-ММ-ДД, оба включительно */
  from: string;
  to: string;
  /** Выбран свой отрезок, а не «последние N месяцев» */
  custom: boolean;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_DAYS = 3 * 366;
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m0: number, d: number) => {
  const t = new Date(Date.UTC(y, m0, d));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
};

/** Ключи месяцев от since до последнего дня периода включительно */
function monthsBetween(since: Date, until: Date): string[] {
  const a = mskParts(since), b = mskParts(new Date(until.getTime() - 1));
  const out: string[] = [];
  for (let y = a.year, m = a.month; y < b.year || (y === b.year && m <= b.month); m === 11 ? (y++, m = 0) : m++) {
    out.push(`${y}-${pad(m + 1)}`);
    if (out.length > 40) break;
  }
  return out;
}

export function periodFromParams(sp: URLSearchParams, now = new Date()): AnalyticsPeriod | { error: string } {
  const fromRaw = sp.get("from");
  // to=today — «по сегодня»: таблица, которая обновляется сама, растёт вместе с периодом
  const today = mskParts(now);
  const toRaw = sp.get("to") === "today" ? iso(today.year, today.month, today.day) : sp.get("to");
  if (fromRaw || toRaw) {
    const a = DAY.exec(fromRaw ?? ""), b = DAY.exec(toRaw ?? "");
    if (!a || !b) return { error: "Укажите обе даты периода" };
    const since = mskToUtc(+a[1], +a[2] - 1, +a[3], 0, 0);
    const until = mskToUtc(+b[1], +b[2] - 1, +b[3] + 1, 0, 0);
    if (isNaN(since.getTime()) || isNaN(until.getTime())) return { error: "Некорректная дата" };
    if (until <= since) return { error: "Конец периода раньше начала" };
    if ((until.getTime() - since.getTime()) / 86_400_000 > MAX_DAYS) return { error: "Период — не больше трёх лет" };
    return { since, until, months: monthsBetween(since, until), from: fromRaw!, to: toRaw!, custom: true };
  }

  // Последние N месяцев, включая текущий: с 1-го числа первого до конца текущего
  const n = Math.min(36, Math.max(1, Math.round(Number(sp.get("months")) || 6)));
  const p = mskParts(now);
  const since = mskToUtc(p.year, p.month - (n - 1), 1, 0, 0);
  const until = mskToUtc(p.year, p.month + 1, 1, 0, 0);
  const lastDay = new Date(Date.UTC(p.year, p.month + 1, 0)).getUTCDate();
  return {
    since, until, months: monthsBetween(since, until),
    from: iso(p.year, p.month - (n - 1), 1), to: iso(p.year, p.month, lastDay), custom: false,
  };
}

/** Конец периода, но не позже «сейчас»: прошедшее считаем только до сегодняшнего момента */
export const pastEnd = (period: AnalyticsPeriod, now: Date) => (period.until > now ? now : period.until);
