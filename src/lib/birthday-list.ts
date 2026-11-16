import { prisma } from "./prisma";
import { daysUntilBirthday, turningAge } from "./birthday";
import { mskParts, mskToUtc } from "./msk";

export interface UpcomingBirthday {
  id: string; firstName: string; lastName: string | null; username: string | null;
  isStaff: boolean; birthday: string; days: number; age: number | null;
  /** Сегодня ему уже писал кто-то из команды — второй раз поздравлять не надо */
  wroteToday: boolean;
  /** Есть куда написать из панели: Telegram или приложение */
  reachable: boolean;
}

/**
 * Дни рождения на ближайшие дни — для «Сегодня» и утренней сводки.
 * Ушедших и дубли не берём; сотрудников берём: коллегу тоже поздравляют
 */
export async function upcomingBirthdays(horizonDays = 14, now = new Date()): Promise<{ list: UpcomingBirthday[]; withBirthday: number }> {
  const users = await prisma.user.findMany({
    where: { birthday: { not: null }, isDuplicate: false, stage: { not: "left" } },
    select: { id: true, firstName: true, lastName: true, username: true, isStaff: true, birthday: true, telegramId: true },
  });
  const list = users
    .map(u => ({ ...u, days: daysUntilBirthday(u.birthday, now) }))
    .filter((u): u is typeof u & { days: number; birthday: string } => u.days !== null && u.days <= horizonDays)
    .sort((a, b) => a.days - b.days || a.firstName.localeCompare(b.firstName, "ru"));

  // «Уже написали сегодня» — по исходящим сообщениям менеджеров с начала дня по Москве
  const t = mskParts(now);
  const dayStart = mskToUtc(t.year, t.month, t.day, 0, 0);
  const todayIds = list.filter(u => u.days === 0).map(u => u.id);
  const wrote = todayIds.length
    ? new Set((await prisma.dialogMessage.findMany({
        where: { fromAdmin: true, createdAt: { gte: dayStart }, dialog: { userId: { in: todayIds } } },
        select: { dialog: { select: { userId: true } } },
      })).map(m => m.dialog.userId))
    : new Set<string>();

  return {
    withBirthday: users.length,
    list: list.map(u => ({
      id: u.id, firstName: u.firstName, lastName: u.lastName, username: u.username, isStaff: u.isStaff,
      birthday: u.birthday, days: u.days, age: turningAge(u.birthday, now),
      wroteToday: wrote.has(u.id), reachable: !!u.telegramId,
    })),
  };
}
