import { prisma } from "./prisma";
import {
  buildAttendanceReport, previousPeriod, changePct,
  type AttendanceReport, type BaseResident,
} from "./attendance-report";

type Period = { start: Date; end: Date; from: string; to: string };

/**
 * Резиденты клуба в периоде — знаменатель охвата. Без сотрудников и дублей.
 * Вышедших берём, только если они вышли уже после начала периода: в нём они
 * ещё были в клубе. Кто вступил после конца периода — не берём. Тех, кто в бот
 * не зашёл, считаем: они резиденты, просто без Telegram
 */
async function residentsIn(p: Period): Promise<BaseResident[]> {
  const users = await prisma.user.findMany({
    where: {
      isStaff: false, isDuplicate: false,
      OR: [{ stage: { not: "left" } }, { stage: "left", leftAt: { gte: p.start } }],
      AND: [{ OR: [{ joinedAt: null }, { joinedAt: { lt: p.end } }] }],
    },
    select: { id: true, firstName: true, lastName: true },
  });
  return users.map(u => ({ id: u.id, name: `${u.firstName} ${u.lastName ?? ""}`.trim() }));
}

async function eventsFor(p: Period) {
  const events = await prisma.event.findMany({
    where: {
      isActive: true,
      // Перенесённое попадает в период и по старой дате
      OR: [{ date: { gte: p.start, lt: p.end } }, { postponedFrom: { gte: p.start, lt: p.end } }],
    },
    select: {
      id: true, title: true, date: true, status: true, postponedFrom: true, statusNote: true, walkIns: true,
      category: { select: { name: true } },
      registrations: { select: { userId: true, status: true, attended: true, walkIn: true, user: { select: { firstName: true, lastName: true, isStaff: true, isDuplicate: true } } } },
      guests: { select: { status: true, attended: true, walkIn: true } },
    },
  });
  return events.map(e => ({
    ...e,
    registrations: e.registrations.map(r => ({
      userId: r.userId, status: r.status, attended: r.attended, walkIn: r.walkIn,
      counts: !r.user.isStaff && !r.user.isDuplicate,
      name: `${r.user.firstName} ${r.user.lastName ?? ""}`.trim(),
    })),
  }));
}

async function reportFor(p: Period, now: Date): Promise<AttendanceReport> {
  const [events, residents] = await Promise.all([eventsFor(p), residentsIn(p)]);
  return buildAttendanceReport(events, p, now, residents);
}

export interface AttendanceWithChange extends AttendanceReport {
  previous: { from: string; to: string; totalVisits: number; residentVisits: number; coverage: number | null; marked: number } | null;
  /** Посещаемость (все посещения) к прошлому периоду, % */
  visitsChange: number | null;
  /** Охват к прошлому периоду, процентные пункты */
  coverageChange: number | null;
}

export async function attendanceWithChange(p: Period, now = new Date()): Promise<AttendanceWithChange> {
  const prevPeriod = previousPeriod(p);
  const [cur, prev] = await Promise.all([
    reportFor(p, now),
    "error" in prevPeriod ? Promise.resolve(null) : reportFor(prevPeriod, now),
  ]);
  return {
    ...cur,
    previous: prev ? { from: prev.from, to: prev.to, totalVisits: prev.totalVisits, residentVisits: prev.residentVisits, coverage: prev.coverage, marked: prev.marked } : null,
    // Сравниваем, только когда отметки есть в обоих периодах: иначе неотмеченный
    // месяц покажет «−100%», хотя люди приходили
    visitsChange: prev && cur.marked > 0 && prev.marked > 0 ? changePct(cur.totalVisits, prev.totalVisits) : null,
    coverageChange: prev && cur.coverage !== null && prev.coverage !== null ? cur.coverage - prev.coverage : null,
  };
}
