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

/**
 * Получателей может быть несколько: «8378476020, 895985611» — уведомление
 * уходит каждому, кнопки под ним работают у любого из них. Разделитель —
 * запятая, пробел или точка с запятой; мусор и повторы отбрасываем
 */
export function parseManagerIds(raw: string | null | undefined): string[] {
  return [...new Set(String(raw ?? "").split(/[\s,;]+/).filter(id => /^\d{3,20}$/.test(id)))];
}

/** Как храним в настройках: «123, 456» */
export const formatManagerIds = (ids: string[]) => ids.join(", ");

/** Кому слать. Читаем каждый раз: ID меняют в панели без перезапуска бота */
export async function getManagerChatIds(botId: string): Promise<string[]> {
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { managerTelegramId: true } });
  return parseManagerIds(bot?.managerTelegramId);
}

/** Первый получатель — для мест, где нужен один адресат */
export async function getManagerChatId(botId: string): Promise<string> {
  return (await getManagerChatIds(botId))[0] ?? "";
}

/** Нажал ли кнопку один из получателей уведомлений этого бота */
export async function isBotManager(botId: string, telegramId: string | number | undefined): Promise<boolean> {
  if (telegramId === undefined || telegramId === "") return false;
  return (await getManagerChatIds(botId)).includes(String(telegramId));
}

/**
 * Разослать всем получателям. Успех — если дошло хотя бы одному; но если
 * кому-то не дошло, это записывается как ошибка: в панели видно, у кого
 * проблема, а остальные уведомления получают
 */
export async function deliverToManagers(
  botId: string,
  send: (chatId: string) => Promise<{ ok: boolean; error?: string }>
): Promise<{ ok: boolean; delivered: string[]; failed: Array<{ chatId: string; error: string }> }> {
  const ids = await getManagerChatIds(botId);
  if (!ids.length) {
    const error = "Telegram ID менеджера не указан в настройках — уведомления отправлять некому.";
    await recordNotifyResult(botId, { ok: false, error });
    return { ok: false, delivered: [], failed: [] };
  }
  const delivered: string[] = [];
  const failed: Array<{ chatId: string; error: string }> = [];
  for (const chatId of ids) {
    const r = await send(chatId).catch(e => ({ ok: false, error: (e as Error).message }));
    if (r.ok) delivered.push(chatId);
    else failed.push({ chatId, error: explainTelegramError(r.error ?? "") });
  }
  await recordNotifyResult(botId, failed.length
    ? { ok: false, error: failed.map(f => (ids.length > 1 ? `${f.chatId}: ${f.error}` : f.error)).join("\n"), chatId: failed[0].chatId }
    : { ok: true, chatId: delivered[0] });
  return { ok: delivered.length > 0, delivered, failed };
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
