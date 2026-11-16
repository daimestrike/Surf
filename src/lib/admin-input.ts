/** Общие правила для учётных записей администраторов. */

export const MIN_PASSWORD = 8;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const ROLES = ["super_admin", "assistant"] as const;
export type AdminRole = (typeof ROLES)[number];

/**
 * Email хранится и ищется как есть, а поиск в SQLite регистрозависимый:
 * учётка «Ivan@Company.com» не находится по «ivan@company.com» и войти не выйдет.
 * Поэтому всегда приводим к нижнему регистру.
 */
export function normalizeEmail(v: unknown): string {
  return String(v ?? "").trim().toLowerCase();
}

/** Возвращает роль, только если она из известного списка */
export function normalizeRole(v: unknown): AdminRole | null {
  const s = String(v ?? "").trim();
  return (ROLES as readonly string[]).includes(s) ? (s as AdminRole) : null;
}

import { prisma } from "./prisma";

/** Поля аккаунта панели, которые отдаём наружу (без пароля) */
export const adminSelect = {
  id: true, email: true, name: true, role: true, createdAt: true, staffUserId: true, canSeeAnalytics: true, sectionAccess: true, lastSeenAt: true,
  staff: { select: { id: true, firstName: true, lastName: true } },
} as const;

/**
 * Проверить, что сотрудник существует и не занят другим аккаунтом.
 * Возвращает id, null (отвязать) или false — занят.
 */
export async function resolveStaffUserId(raw: unknown, exceptAdminId?: string): Promise<string | null | false> {
  const id = String(raw ?? "").trim();
  if (!id) return null;
  const staff = await prisma.user.findFirst({ where: { id, isStaff: true }, select: { adminAccount: { select: { id: true } } } });
  if (!staff) return null;
  if (staff.adminAccount && staff.adminAccount.id !== exceptAdminId) return false;
  return id;
}
