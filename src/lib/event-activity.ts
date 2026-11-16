import { residentState, IN_CLUB, type ResidentLike } from "./resident-state";

/**
 * «Не ходит на мероприятия» — пометка для менеджеров: такого резидента пора
 * лично позвать. Считаем только тех, кто в клубе (вместе с не зашедшими в бот),
 * и не трогаем новичков: за первый месяц человек мог просто не успеть.
 */
export const INACTIVE_AFTER_DAYS = 60;
export const NEWCOMER_DAYS = 30;
const DAY = 86_400_000;

export interface ActivityInput extends ResidentLike {
  joinedAt?: string | Date | null;
  createdAt: string | Date;
  registrations: Array<{ attended?: boolean | null; event: { date: string | Date } }>;
}

export function eventActivity(u: ActivityInput, now = new Date()): { lastVisit: Date | null; inactive: boolean } {
  let lastVisit: Date | null = null;
  for (const r of u.registrations) {
    if (r.attended !== true) continue;
    const d = new Date(r.event.date);
    if (d <= now && (!lastVisit || d > lastVisit)) lastVisit = d;
  }
  if (!IN_CLUB.includes(residentState(u))) return { lastVisit, inactive: false };
  const since = new Date(u.joinedAt ?? u.createdAt);
  if (now.getTime() - since.getTime() < NEWCOMER_DAYS * DAY) return { lastVisit, inactive: false };
  const inactive = !lastVisit || now.getTime() - lastVisit.getTime() > INACTIVE_AFTER_DAYS * DAY;
  return { lastVisit, inactive };
}

/** Подпись пометки: «ни разу» или «с 12 сентября» */
export function inactiveLabel(lastVisit: Date | null): string {
  return lastVisit
    ? `не был на мероприятиях с ${lastVisit.toLocaleDateString("ru-RU", { day: "numeric", month: "long", timeZone: "Europe/Moscow" })}`
    : "ещё не был ни на одном мероприятии";
}
