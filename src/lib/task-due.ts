import { mskParts, toMskInputValue } from "./msk";

/**
 * Сроки задач по московскому календарю: в какую группу попадает задача на
 * виде «По срокам» и какая дата получится, если перетащить её в группу или
 * нажать «на завтра». Модуль без базы — его читает страница.
 */

export type DueBucket = "overdue" | "today" | "tomorrow" | "week" | "nextweek" | "later" | "none";

export const DUE_BUCKETS: Array<{ key: DueBucket; label: string; tone: string }> = [
  { key: "overdue", label: "Просрочено", tone: "text-red-600" },
  { key: "today", label: "Сегодня", tone: "text-amber-700" },
  { key: "tomorrow", label: "Завтра", tone: "text-[#1d1d1f]" },
  { key: "week", label: "На этой неделе", tone: "text-[#1d1d1f]" },
  { key: "nextweek", label: "На следующей неделе", tone: "text-[#1d1d1f]" },
  { key: "later", label: "Позже", tone: "text-[#545458]" },
  { key: "none", label: "Без срока", tone: "text-[#6e6e73]" },
];

/** Номер дня по МСК и день недели (0 — понедельник) */
const dayNo = (d: Date) => { const p = mskParts(d); return Math.floor(Date.UTC(p.year, p.month, p.day) / 86_400_000); };
const weekday = (n: number) => (new Date(n * 86_400_000).getUTCDay() + 6) % 7;

/** Срок без времени хранится вечером дня — 21:00 МСК: так он не «просрочен» с утра */
export const DATE_ONLY_HOUR = 21;
export function hasTime(due: Date | string): boolean {
  const p = mskParts(new Date(due));
  return !(p.hours === DATE_ONLY_HOUR && p.minutes === 0) && !(p.hours === 23 && p.minutes === 59);
}

export function bucketOf(due: Date | string | null, now: Date = new Date()): DueBucket {
  if (!due) return "none";
  const d = new Date(due);
  if (d.getTime() < now.getTime()) return "overdue";
  const day = dayNo(d), today = dayNo(now);
  if (day === today) return "today";
  if (day === today + 1) return "tomorrow";
  const weekEnd = today + (6 - weekday(today));
  if (day <= weekEnd) return "week";
  if (day <= weekEnd + 7) return "nextweek";
  return "later";
}

/** «ГГГГ-ММ-ДДTчч:мм» по МСК: день — номер, время — от прежнего срока или вечер */
function stamp(day: number, prev: Date | string | null): string {
  const time = prev && hasTime(prev) ? toMskInputValue(prev).slice(11, 16) : `${DATE_ONLY_HOUR}:00`;
  return `${new Date(day * 86_400_000).toISOString().slice(0, 10)}T${time}`;
}

/**
 * Дата для группы, куда бросили задачу. Время суток сохраняется — переносим
 * день, а не встречу в 15:00 на 21:00. null у «Без срока» — убрать срок;
 * undefined — в группу бросить нельзя (просрочено или неделя уже кончилась)
 */
export function dueForBucket(bucket: DueBucket, prev: Date | string | null, now: Date = new Date()): string | null | undefined {
  const today = dayNo(now);
  const weekEnd = today + (6 - weekday(today));
  switch (bucket) {
    case "today": return stamp(today, prev);
    case "tomorrow": return stamp(today + 1, prev);
    // Пятница этой недели, а если она уже прошла или завтра — воскресенье
    case "week": {
      const friday = weekEnd - 2;
      const day = friday > today + 1 ? friday : weekEnd > today + 1 ? weekEnd : null;
      return day === null ? undefined : stamp(day, prev);
    }
    case "nextweek": return stamp(weekEnd + 1, prev);
    case "later": return stamp(weekEnd + 8, prev);
    case "none": return null;
    default: return undefined;
  }
}

/** Быстрый перенос: от прежнего срока, а без него — от сегодня */
export function shiftDue(prev: Date | string | null, days: number, now: Date = new Date()): string {
  const from = prev ? Math.max(dayNo(new Date(prev)), dayNo(now)) : dayNo(now);
  return stamp(from + days, prev);
}

export const PRIORITY_INFO: Record<string, { label: string; tone: string }> = {
  urgent: { label: "Срочно", tone: "bg-red-50 text-red-700" },
  normal: { label: "Обычно", tone: "bg-black/[0.04] text-[#545458]" },
  low: { label: "Не срочно", tone: "bg-sky-50 text-sky-700" },
};
