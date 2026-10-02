import { prisma } from "./prisma";

/**
 * Сотрудник клуба — карточка резидента с галочкой «Сотрудник» (User.isStaff).
 *
 * Ответственные за заявки, резидентов и задачи, кураторы групп выбираются
 * из них, а не из аккаунтов панели: Ксюша и Ангелина работают в Telegram и
 * могут вообще не заходить в панель, а уведомления «вам передали заявку»
 * должны доходить именно до них. Telegram ID у сотрудника уже есть — он
 * пользуется тем же ботом.
 */

export const staffSelect = { id: true, firstName: true, lastName: true, telegramId: true } as const;

export interface StaffRef { id: string; name: string; telegramId: string | null }

type StaffRow = { id: string; firstName: string; lastName: string | null; telegramId?: string | null };

export function staffRef(u: StaffRow | null | undefined): StaffRef | null {
  if (!u) return null;
  return { id: u.id, name: `${u.firstName} ${u.lastName ?? ""}`.trim(), telegramId: u.telegramId ?? null };
}

/** Все сотрудники — для выпадающих списков */
export async function listStaff(): Promise<StaffRef[]> {
  const rows = await prisma.user.findMany({
    where: { isStaff: true, isDuplicate: false, status: "active" },
    select: staffSelect,
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
  });
  return rows.map(r => staffRef(r)!);
}
