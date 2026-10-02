import { prisma } from "./prisma";

/**
 * Доставка уведомлений тому, кто указан в «Telegram ID менеджера».
 *
 * Раньше каждое место слало сообщение само и глушило ошибку в try/catch:
 * если менеджер сменил аккаунт, заблокировал бота или после смены токена не
 * написал новому боту — уведомления просто переставали приходить, и заметить
 * это можно было только по тишине. Теперь адресат читается из настроек в момент
 * отправки, ошибка сохраняется и видна в панели, а неудачная отправка
 * повторяется один раз.
 */

export interface NotifyResult {
  ok: boolean;
  error?: string;
  chatId?: string;
}

/** Кому слать. Читаем каждый раз: ID меняют в панели без перезапуска бота */
export async function getManagerChatId(botId: string): Promise<string> {
  const bot = await prisma.bot.findUnique({ where: { id: botId } });
  return (bot?.managerTelegramId ?? "").trim();
}

/** Понятная причина вместо технического ответа Telegram */
export function explainTelegramError(raw: string): string {
  const text = raw.toLowerCase();
  if (text.includes("chat not found")) {
    return "Telegram не знает такого получателя: проверьте ID и попросите менеджера написать боту — без этого бот не может писать первым.";
  }
  if (text.includes("bot was blocked")) {
    return "Менеджер заблокировал бота — уведомления не дойдут, пока он не разблокирует.";
  }
  if (text.includes("bot can't initiate conversation")) {
    return "Менеджер ещё не писал этому боту. После смены токена нужно заново нажать «Старт» в новом боте.";
  }
  if (text.includes("user is deactivated")) {
    return "Аккаунт менеджера в Telegram удалён — укажите другой ID.";
  }
  return raw;
}

/** Запоминаем исход доставки, чтобы панель могла показать проблему */
export async function recordNotifyResult(botId: string, result: NotifyResult): Promise<void> {
  try {
    await prisma.bot.update({
      where: { id: botId },
      data: result.ok
        ? { notifyOkAt: new Date(), notifyError: "", notifyErrorAt: null }
        : { notifyError: result.error ?? "неизвестная ошибка", notifyErrorAt: new Date() },
    });
  } catch (e) {
    console.error("[notify] не удалось записать состояние доставки:", (e as Error).message);
  }
}
