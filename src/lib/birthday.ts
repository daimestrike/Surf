/**
 * Дни рождения резидентов.
 *
 * Хранится строкой: «1985-03-12», а если год неизвестен — «--03-12» (так
 * ISO 8601 записывает ежегодную дату). Не DateTime: день рождения — это день
 * в календаре, а не момент времени. В DateTime он съезжал бы на сутки от
 * часового пояса, а без года его вовсе не записать.
 *
 * Разбирает то, что встречается в таблицах клуба и что набирает менеджер:
 * «12.03.1985», «12.03.85», «12.03», «12 марта», «1985-03-12» и число-дату
 * Excel (ячейка с форматом даты приходит числом дней с 1900 года).
 */
import { mskParts } from "./msk";

/** Месяц по первым трём буквам: «мар», «марта», «март» — всё март */
const MONTH_BY_PREFIX: Record<string, number> = {
  янв: 1, фев: 2, мар: 3, апр: 4, мая: 5, май: 5, июн: 6, июл: 7, авг: 8, сен: 9, окт: 10, ноя: 11, дек: 12,
};
const MONTH_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const DAYS_IN = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const pad = (n: number) => String(n).padStart(2, "0");

function build(day: number, month: number, year: number | null, now = new Date()): string | null {
  if (!Number.isInteger(day) || !Number.isInteger(month) || month < 1 || month > 12 || day < 1 || day > DAYS_IN[month - 1]) return null;
  if (year !== null) {
    const thisYear = mskParts(now).year;
    if (year < 1900 || year > thisYear) return null;
    // 29 февраля бывает только в високосный год
    if (month === 2 && day === 29 && !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0))) return null;
    return `${year}-${pad(month)}-${pad(day)}`;
  }
  return `--${pad(month)}-${pad(day)}`;
}

/** Двузначный год: «85» — 1985, «03» — 2003, если такой год уже наступил */
function fullYear(y: number, now: Date): number {
  if (y >= 100) return y;
  const current = mskParts(now).year % 100;
  return y <= current ? 2000 + y : 1900 + y;
}

/** Нормальная форма или null, если это не дата рождения */
export function parseBirthday(raw: unknown, now = new Date()): string | null {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Date && !isNaN(raw.getTime())) return build(raw.getUTCDate(), raw.getUTCMonth() + 1, raw.getUTCFullYear(), now);
  if (typeof raw === "number") {
    // Число дней Excel: 1 = 1900-01-01, с его ошибкой про 29.02.1900 — отсчёт от 1899-12-30
    if (raw < 1 || raw > 80_000) return null;
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(raw) * 86_400_000);
    return build(d.getUTCDate(), d.getUTCMonth() + 1, d.getUTCFullYear(), now);
  }
  const s = String(raw).trim().toLowerCase().replace(/ё/g, "е").replace(/\s+г(ода?|\.)?$/, "");
  if (!s) return null;

  // Уже нормальная форма или ISO из базы/формы
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:t.*)?$/.exec(s);
  if (m) return build(+m[3], +m[2], +m[1], now);
  m = /^--(\d{2})-(\d{2})$/.exec(s);
  if (m) return build(+m[2], +m[1], null, now);

  // 12.03.1985, 12/03/85, 12-03, 12.03
  m = /^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2}|\d{4}))?$/.exec(s);
  if (m) return build(+m[1], +m[2], m[3] ? fullYear(+m[3], now) : null, now);

  // 12 марта 1985, 12 мар 85
  m = /^(\d{1,2})\s+([а-я]+)\.?(?:\s+(\d{2}|\d{4}))?$/.exec(s);
  if (m) {
    const month = MONTH_BY_PREFIX[m[2].slice(0, 3)];
    if (month) return build(+m[1], month, m[3] ? fullYear(+m[3], now) : null, now);
  }

  // Число из ячейки, которое пришло строкой
  if (/^\d{5}(\.\d+)?$/.test(s)) return parseBirthday(Number(s), now);
  return null;
}

export interface BirthdayParts { day: number; month: number; year: number | null }

export function birthdayParts(b: string | null | undefined): BirthdayParts | null {
  const m = b ? /^(\d{4}|-)-(\d{2})-(\d{2})$/.exec(b) : null;
  if (!m) return null;
  return { year: m[1] === "-" ? null : +m[1], month: +m[2], day: +m[3] };
}

/** «12 марта 1985» / «12 марта» */
export function formatBirthday(b: string | null | undefined, withYear = true): string {
  const p = birthdayParts(b);
  if (!p) return "";
  return `${p.day} ${MONTH_GEN[p.month - 1]}${withYear && p.year ? ` ${p.year}` : ""}`;
}

/** Для поля ввода: «12.03.1985» / «12.03» */
export function birthdayInput(b: string | null | undefined): string {
  const p = birthdayParts(b);
  if (!p) return "";
  return `${pad(p.day)}.${pad(p.month)}${p.year ? `.${p.year}` : ""}`;
}

/**
 * Через сколько дней ближайший день рождения по Москве: 0 — сегодня.
 * Родившихся 29 февраля в невисокосный год поздравляем 28-го
 */
export function daysUntilBirthday(b: string | null | undefined, now = new Date()): number | null {
  const p = birthdayParts(b);
  if (!p) return null;
  const t = mskParts(now);
  const today = Date.UTC(t.year, t.month, t.day);
  const at = (year: number) => {
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const day = p.month === 2 && p.day === 29 && !leap ? 28 : p.day;
    return Date.UTC(year, p.month - 1, day);
  };
  let next = at(t.year);
  if (next < today) next = at(t.year + 1);
  return Math.round((next - today) / 86_400_000);
}

/** Сколько исполнится в ближайший день рождения; null — год неизвестен */
export function turningAge(b: string | null | undefined, now = new Date()): number | null {
  const p = birthdayParts(b);
  const days = daysUntilBirthday(b, now);
  if (!p?.year || days === null) return null;
  const t = mskParts(now);
  const nextYear = days === 0 || p.month - 1 > t.month || (p.month - 1 === t.month && p.day >= t.day) ? t.year : t.year + 1;
  return nextYear - p.year;
}

/** «сегодня», «завтра», «через 5 дней» */
export function whenText(days: number): string {
  if (days === 0) return "сегодня";
  if (days === 1) return "завтра";
  const n = days % 10, h = days % 100;
  const word = n === 1 && h !== 11 ? "день" : n >= 2 && n <= 4 && (h < 12 || h > 14) ? "дня" : "дней";
  return `через ${days} ${word}`;
}

/** «41 год», «42 года», «45 лет» */
export function yearsText(n: number): string {
  const d = n % 10, h = n % 100;
  return `${n} ${d === 1 && h !== 11 ? "год" : d >= 2 && d <= 4 && (h < 12 || h > 14) ? "года" : "лет"}`;
}

/** Значение из формы: null — пусто (стереть), false — не разобрали */
export function birthdayFromInput(v: unknown, now = new Date()): string | null | false {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  return parseBirthday(v, now) ?? false;
}

export const BIRTHDAY_ERROR = "День рождения: напишите как 12.03.1985 или 12.03, если год неизвестен";
