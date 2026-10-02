import { prisma } from "./prisma";

/** Добавление в одну группу сохраняет остальные членства и историю. */
export async function addUserToGroup(userId: string, groupId: string, note = ""): Promise<void> {
  await prisma.$transaction(async tx => {
    const current = await tx.groupMembership.findFirst({ where: { userId, groupId, to: null } });
    if (!current) await tx.groupMembership.create({ data: { userId, groupId, note } });
  });
}

/** Закрываем только выбранную группу; повторное удаление ничего не меняет. */
export async function removeUserFromGroup(userId: string, groupId: string): Promise<void> {
  await prisma.groupMembership.updateMany({ where: { userId, groupId, to: null }, data: { to: new Date() } });
}
