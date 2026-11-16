import { prisma } from "./prisma";
import { parseUntilInput } from "./membership";
import { extendMembership } from "./membership-ops";
import { canToggleAccess, tracksMembership } from "./resident-state";

/**
 * Массовые действия над выбранными резидентами из списка.
 *
 * Каждое действие делается тем же путём, что и для одного человека из
 * карточки: продление пишет историю членства, дата — тоже. Кому действие не
 * положено (сотруднику продлевать нечего, вышедшему доступ открывают
 * возвратом в клуб), тот пропускается с причиной — менеджер видит, кого и почему.
 */

export const MAX_BULK = 500;

export type BulkAction =
  | { type: "extend"; months: number; tariffId?: string | null; amount?: number; note?: string }
  | { type: "set_until"; paidUntil: string; note?: string }
  | { type: "moderator"; value: boolean }
  | { type: "access"; status: "active" | "blocked" };

export interface BulkResult {
  done: number;
  skipped: Array<{ id: string; name: string; reason: string }>;
}

/** Разбор тела запроса. Ошибка — текстом для менеджера */
export function parseBulkAction(body: unknown): BulkAction | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  switch (b.type) {
    case "extend": {
      const months = Number(b.months);
      if (!Number.isInteger(months) || months < 1 || months > 60) return { error: "Продлить можно на срок от 1 до 60 месяцев" };
      const amount = Number.isFinite(Number(b.amount)) ? Math.max(0, Math.round(Number(b.amount))) : 0;
      return { type: "extend", months, tariffId: b.tariffId ? String(b.tariffId) : null, amount, note: String(b.note ?? "").trim() };
    }
    case "set_until": {
      const raw = String(b.paidUntil ?? "").trim();
      if (!parseUntilInput(raw)) return { error: "Укажите дату окончания членства" };
      return { type: "set_until", paidUntil: raw, note: String(b.note ?? "").trim() };
    }
    case "moderator":
      return { type: "moderator", value: b.value === true };
    case "access":
      if (b.status !== "active" && b.status !== "blocked") return { error: "Неизвестный статус доступа" };
      return { type: "access", status: b.status };
    default:
      return { error: "Неизвестное действие" };
  }
}

export async function applyBulk(ids: string[], action: BulkAction, adminName: string): Promise<BulkResult> {
  const unique = [...new Set(ids)].slice(0, MAX_BULK);
  const users = await prisma.user.findMany({
    where: { id: { in: unique } },
    select: { id: true, firstName: true, lastName: true, isStaff: true, stage: true, status: true, telegramId: true, paidUntil: true, isModerator: true },
  });
  const result: BulkResult = { done: 0, skipped: [] };
  const skip = (u: { id: string; firstName: string; lastName: string | null }, reason: string) =>
    result.skipped.push({ id: u.id, name: `${u.firstName} ${u.lastName ?? ""}`.trim(), reason });

  const missing = unique.filter(id => !users.some(u => u.id === id));
  for (const id of missing) result.skipped.push({ id, name: "—", reason: "карточка не найдена" });

  if (action.type === "extend" && action.tariffId) {
    const tariff = await prisma.tariff.findUnique({ where: { id: action.tariffId }, select: { id: true } });
    if (!tariff) throw new Error("Тариф не найден");
  }
  const until = action.type === "set_until" ? parseUntilInput(action.paidUntil) : null;

  for (const u of users) {
    switch (action.type) {
      case "extend":
      case "set_until":
        if (!tracksMembership(u)) { skip(u, u.isStaff ? "сотрудник — членства нет" : "вышел из клуба"); continue; }
        if (action.type === "extend") {
          await extendMembership(u.id, {
            months: action.months, tariffId: action.tariffId ?? null, amount: action.amount ?? 0,
            note: action.note || "массовое продление", adminName,
          });
        } else {
          await prisma.$transaction([
            prisma.user.update({ where: { id: u.id }, data: { paidUntil: until } }),
            prisma.membershipLog.create({
              data: { userId: u.id, from: u.paidUntil, until, months: 0, source: "manual", adminName, note: action.note || "дата задана массово" },
            }),
          ]);
        }
        break;
      case "moderator":
        if (u.isModerator === action.value) { skip(u, action.value ? "уже модератор" : "и так не модератор"); continue; }
        await prisma.user.update({ where: { id: u.id }, data: { isModerator: action.value } });
        break;
      case "access":
        if (!canToggleAccess(u)) { skip(u, "вышел из клуба — доступ открывают возвратом в клуб"); continue; }
        if (u.status === action.status) { skip(u, action.status === "active" ? "доступ и так открыт" : "доступ и так закрыт"); continue; }
        await prisma.user.update({ where: { id: u.id }, data: { status: action.status } });
        break;
    }
    result.done++;
  }
  return result;
}
