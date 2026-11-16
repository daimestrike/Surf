import { prisma } from "../lib/prisma";

/**
 * Кто нажал кнопку в Telegram: сотрудник из панели, если его Telegram
 * привязан к карточке сотрудника. Имя — для истории, adminId — для диалога
 */
export async function staffByTelegram(telegramId: string): Promise<{ name: string; adminId: string | null }> {
  const staff = await prisma.user.findUnique({ where: { telegramId }, select: { id: true, firstName: true, lastName: true } });
  if (staff) {
    const admin = await prisma.admin.findUnique({ where: { staffUserId: staff.id }, select: { id: true, name: true } });
    const name = admin?.name || `${staff.firstName} ${staff.lastName ?? ""}`.trim();
    return { name: `${name} (Telegram)`, adminId: admin?.id ?? null };
  }
  return { name: "Менеджер (Telegram)", adminId: null };
}
