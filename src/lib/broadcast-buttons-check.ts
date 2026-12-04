import { prisma } from "./prisma";
import { parseModules } from "../bot/types";
import { parseBroadcastButtons, validateBroadcastButtons, type BroadcastButton } from "./broadcast-buttons";

/**
 * Проверка кнопок рассылки на сервере: подпись и ссылка, умеет ли бот такое
 * действие и существует ли мероприятие. Возвращает кнопки или текст ошибки
 */
export async function checkBroadcastButtons(raw: unknown, botId: string): Promise<{ buttons: BroadcastButton[] } | { error: string }> {
  const buttons = parseBroadcastButtons(raw);
  if (!buttons.length) return { buttons };
  // Старые рассылки без бота уходят от основного — его и проверяем
  const bot = botId
    ? await prisma.bot.findUnique({ where: { id: botId }, select: { modules: true } })
    : await prisma.bot.findFirst({ where: { isPrimary: true }, select: { modules: true } });
  const problem = validateBroadcastButtons(buttons, !!bot && parseModules(bot.modules).includes("club"));
  if (problem) return { error: problem };
  for (const b of buttons) {
    if (b.action !== "event") continue;
    const event = await prisma.event.findUnique({ where: { id: b.target! }, select: { id: true, showInBot: true, isActive: true } });
    if (!event) return { error: `Кнопка «${b.text}»: мероприятие не найдено` };
    if (!event.isActive || !event.showInBot) return { error: `Кнопка «${b.text}»: мероприятие скрыто из бота — резидент его не откроет` };
  }
  return { buttons };
}
