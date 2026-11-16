import { prisma } from "@/lib/prisma";

/**
 * Кто из резидентов пользуется приложением: есть живая сессия — не отозвана
 * и не истекла. По этому признаку панель решает, куда доставлять ответ.
 */
export async function appUserIds(userIds: string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const rows = await prisma.appSession.findMany({
    where: { userId: { in: userIds }, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { userId: true },
    distinct: ["userId"],
  });
  return new Set(rows.map(r => r.userId));
}

export async function usesApp(userId: string): Promise<boolean> {
  return (await appUserIds([userId])).has(userId);
}
