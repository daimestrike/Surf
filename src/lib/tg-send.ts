/**
 * Отправка сообщений в Telegram из веб-процесса.
 *
 * Основной путь — локальный мост в процессе бота (он держит keep-alive соединение
 * с api.telegram.org и отвечает только после реальной отправки). Прямой запрос
 * оставлен запасным: у хостера бывают срывы DNS к api.telegram.org, и наоборот —
 * процесс бота может быть перезапущен.
 *
 * Ботов несколько, поэтому у отправки всегда есть адресант: botId выбирает, чьим
 * именем уйдёт сообщение. Не указан — уходит от клубного бота.
 */
import { getBotToken } from "./bot-token";

const BRIDGE_URL = process.env.BOT_BRIDGE_URL || "http://127.0.0.1:3100";

export interface TgResult {
  ok: boolean;
  error?: string;
}

/** Кнопки под сообщением — в формате Telegram Bot API */
export interface InlineMarkup {
  inline_keyboard: Array<Array<{ text: string; callback_data?: string; url?: string }>>;
}

async function viaBridge(botId: string, chatId: string, text: string, replyMarkup?: InlineMarkup): Promise<TgResult | null> {
  try {
    const res = await fetch(`${BRIDGE_URL}/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ botId, chatId, text, parseMode: "HTML", replyMarkup }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) return null; // мост отвечает, но сломан — пробуем напрямую
    return await res.json();
  } catch {
    return null; // моста нет — процесс бота не поднят
  }
}

async function direct(botId: string, chatId: string, text: string, replyMarkup?: InlineMarkup): Promise<TgResult> {
  const token = await getBotToken(botId);
  if (!token) return { ok: false, error: "Токен бота не задан" };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true, ...(replyMarkup ? { reply_markup: replyMarkup } : {}) }),
      signal: AbortSignal.timeout(20_000),
    });
    const data = await res.json();
    if (!data.ok) return { ok: false, error: data.description || "Telegram отклонил сообщение" };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/**
 * Отправляет сообщение и возвращает честный результат доставки.
 * botId не указан — шлёт клубный бот. replyMarkup — кнопки под сообщением.
 */
export async function sendToTelegram(chatId: string, text: string, botId = "", replyMarkup?: InlineMarkup): Promise<TgResult> {
  const bridged = await viaBridge(botId, chatId, text, replyMarkup);
  if (bridged) return bridged;
  return direct(botId, chatId, text, replyMarkup);
}

/**
 * Сообщение в группу с закреплением — правила чата из панели. Закрепить может
 * только процесс бота, поэтому без моста не отправляем: правила без закрепа
 * потерялись бы в ленте, а повторная публикация дала бы дубль
 */
export async function sendPinnedToTelegram(chatId: string, text: string, botId: string, pin: boolean): Promise<TgResult & { warning?: string }> {
  try {
    const res = await fetch(`${BRIDGE_URL}/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ botId, chatId, text, parseMode: "HTML", pin }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) return { ok: false, error: "Процесс бота не отвечает — попробуйте через минуту" };
    return await res.json();
  } catch {
    return { ok: false, error: "Процесс бота не отвечает — попробуйте через минуту" };
  }
}

/**
 * Сообщение с картинкой. Файл с диска веб-процесс отправить сам не может —
 * сеть к api.telegram.org из него блокируется, поэтому только через мост.
 * Не дошло — отправляем хотя бы текст, чтобы анонс не пропал совсем.
 */
export async function sendPhotoToTelegram(
  chatId: string,
  photo: { url?: string; path?: string },
  caption: string,
  botId = ""
): Promise<TgResult & { withPhoto: boolean }> {
  try {
    const res = await fetch(`${BRIDGE_URL}/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ botId, chatId, text: caption, parseMode: "HTML", photo }),
      signal: AbortSignal.timeout(60_000),
    });
    if (res.ok) {
      const result: TgResult = await res.json();
      if (result.ok) return { ...result, withPhoto: true };
    }
  } catch {
    // Моста нет или он не справился — ниже уходит обычный текст
  }

  const fallback = await sendToTelegram(chatId, caption, botId);
  return { ...fallback, withPhoto: false };
}

/** Без автоматического повтора: при таймауте Telegram мог уже принять видео. */
export async function sendVideoToTelegram(chatId: string, videoNoteId: string, text: string, botId: string, replyMarkup?: InlineMarkup): Promise<TgResult & { videoSent?: boolean }> {
  try {
    const res = await fetch(`${BRIDGE_URL}/send`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ botId, chatId, videoNoteId, text, parseMode: "HTML", ...(replyMarkup ? { replyMarkup } : {}) }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) return { ok: false, error: "Процесс бота недоступен" };
    const result = await res.json();
    return { ok: result.ok === true, videoSent: result.videoSent === true, error: result.ok ? undefined : (result.videoSent ? "Кружок доставлен, текст не доставлен" : "Не удалось отправить кружок. Проверьте доступность бота и чат получателя.") };
  } catch {
    return { ok: false, error: "Подтверждение доставки не получено. Проверьте чат Telegram перед повтором, чтобы не отправить кружок дважды." };
  }
}

/**
 * Документ с диска (договор, счёт). Только через мост — веб-процесс к
 * api.telegram.org не ходит. Без моста честно говорим, что не вышло:
 * слать один текст вместо договора смысла нет.
 */
export async function sendDocumentToTelegram(
  chatId: string,
  document: { path: string; filename?: string },
  caption: string,
  botId = ""
): Promise<TgResult> {
  try {
    const res = await fetch(`${BRIDGE_URL}/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ botId, chatId, text: caption, parseMode: "HTML", document }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) return { ok: false, error: "Процесс бота недоступен" };
    return await res.json();
  } catch {
    return { ok: false, error: "Процесс бота не отвечает — документ не отправлен" };
  }
}
