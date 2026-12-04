import { prisma } from "./prisma";
import { mskParts, mskToUtc } from "./msk";

/**
 * «Кто пришёл?» — на следующий день после мероприятия.
 *
 * Без отметок «был / не пришёл» процент посещаемости в аналитике считается по
 * тем немногим, кого отметили, и врёт. Отмечать в панели после мероприятия
 * забывают, поэтому утром менеджеру клубного бота приходит список вчерашних
 * участников с кнопками — отметить можно прямо из Telegram (src/bot/attendance.ts).
 *
 * Только тем, кого ещё не отмечали; отменённые и перенесённые из таблицы
 * мероприятия не спрашиваем. Участникам бот ничего не пишет.
 */

export type AttendanceKind = "r" | "g";
export interface AttendanceItem { kind: AttendanceKind; id: string; name: string }
export interface AttendanceAsk {
  eventId: string;
  text: string;
  items: AttendanceItem[];
}

/** Строк с кнопками под одним сообщением — дальше Telegram тесно */
export const ATTENDANCE_ROWS_MAX = 30;

const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const full = (p: { firstName: string; lastName: string | null }) => `${p.firstName} ${p.lastName ?? ""}`.trim();
const when = (d: Date) => {
  const p = mskParts(d);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(p.day)}.${pad(p.month + 1)} в ${pad(p.hours)}:${pad(p.minutes)}`;
};

/** Ссылка на мероприятие в панели — только если адрес панели известен и https */
export function eventLink(eventId: string): string {
  const base = (process.env.NEXTAUTH_URL ?? "").replace(/\/+$/, "");
  return /^https:\/\//.test(base) ? `${base}/events?view=past&event=${eventId}` : "";
}

/** Вчерашние (по Москве) мероприятия, где есть участники без отметки */
export async function buildAttendanceAsks(now = new Date()): Promise<AttendanceAsk[]> {
  const p = mskParts(now);
  const since = mskToUtc(p.year, p.month, p.day - 1, 0, 0);
  const until = mskToUtc(p.year, p.month, p.day, 0, 0);
  const events = await prisma.event.findMany({
    where: { date: { gte: since, lt: until }, status: { not: "cancelled" }, archiveKey: null },
    orderBy: { date: "asc" },
    select: {
      id: true, title: true, date: true,
      registrations: { where: { status: "paid", walkIn: false }, select: { id: true, attended: true, user: { select: { firstName: true, lastName: true } } } },
      guests: { where: { status: "paid", walkIn: false }, select: { id: true, attended: true, firstName: true, lastName: true } },
    },
  });

  const asks: AttendanceAsk[] = [];
  for (const e of events) {
    const total = e.registrations.length + e.guests.length;
    const items: AttendanceItem[] = [
      ...e.registrations.filter(r => r.attended === null).map(r => ({ kind: "r" as const, id: r.id, name: full(r.user) }))
        .sort((a, b) => a.name.localeCompare(b.name, "ru")),
      ...e.guests.filter(g => g.attended === null).map(g => ({ kind: "g" as const, id: g.id, name: `${full(g)} (гость)` }))
        .sort((a, b) => a.name.localeCompare(b.name, "ru")),
    ];
    if (!items.length) continue; // всех уже отметили — не беспокоим

    const shown = items.slice(0, ATTENDANCE_ROWS_MAX);
    const rest = items.length - shown.length;
    const link = eventLink(e.id);
    const lines = [
      `📝 <b>Кто пришёл на «${esc(e.title)}»?</b>`,
      `${when(e.date)} · участников ${total}, без отметки ${items.length}`,
      "",
      "Нажмите ✅ или ❌ у каждого — отметка сразу появится в панели и в посещаемости. «Остальные пришли» отметит всех, кого ещё не отметили.",
    ];
    if (rest > 0) lines.push(`\nЕщё ${rest} — в панели${link ? `: ${link}` : ""}`);
    else if (link) lines.push(`\nВ панели: ${link}`);
    asks.push({ eventId: e.id, text: lines.join("\n"), items: shown });
  }
  return asks;
}

/** Отметить одного участника. attended = null — снять отметку. Записи нет — null */
export async function markAttendance(kind: AttendanceKind, id: string, attended: boolean | null): Promise<{ name: string; eventId: string } | null> {
  if (kind === "r") {
    const reg = await prisma.eventRegistration.findUnique({ where: { id }, select: { eventId: true, user: { select: { firstName: true, lastName: true } } } });
    if (!reg) return null;
    await prisma.eventRegistration.update({ where: { id }, data: { attended } });
    return { name: full(reg.user), eventId: reg.eventId };
  }
  const guest = await prisma.eventGuest.findUnique({ where: { id }, select: { eventId: true, firstName: true, lastName: true } });
  if (!guest) return null;
  await prisma.eventGuest.update({ where: { id }, data: { attended } });
  return { name: `${full(guest)} (гость)`, eventId: guest.eventId };
}

/** «Остальные пришли»: всем подтверждённым без отметки — «был». Отмеченных не трогаем */
export async function markRestCame(eventId: string): Promise<{ registrations: string[]; guests: string[] }> {
  const where = { eventId, status: "paid", attended: null, walkIn: false };
  const [regs, guests] = await Promise.all([
    prisma.eventRegistration.findMany({ where, select: { id: true } }),
    prisma.eventGuest.findMany({ where, select: { id: true } }),
  ]);
  await prisma.$transaction([
    prisma.eventRegistration.updateMany({ where: { id: { in: regs.map(r => r.id) } }, data: { attended: true } }),
    prisma.eventGuest.updateMany({ where: { id: { in: guests.map(g => g.id) } }, data: { attended: true } }),
  ]);
  return { registrations: regs.map(r => r.id), guests: guests.map(g => g.id) };
}
