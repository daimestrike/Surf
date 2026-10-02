import { prisma } from "./prisma";

/**
 * Токены ботов.
 *
 * Источник истины — таблица Bot; переменная окружения BOT_TOKEN осталась
 * запасной для клубного бота (он работал на ней, пока ботов было по одному).
 *
 * Неверный токен оставил бы клуб без бота, поэтому сохранить его можно только
 * после успешной проверки через getMe — см. verifyBotToken.
 */

/** Формат токена BotFather: 123456789:AA... */
export const TOKEN_RE = /^\d{5,}:[A-Za-z0-9_-]{30,}$/;

export interface BotIdentity {
  ok: boolean;
  error?: string;
  /** Данные бота, которому принадлежит токен — показываем админу, чтобы он видел, куда переключается */
  username?: string;
  name?: string;
  id?: number;
}

/** Спрашивает у Telegram, чей это токен. Единственный способ убедиться, что он рабочий. */
export async function verifyBotToken(token: string): Promise<BotIdentity> {
  const value = token.trim();
  if (!TOKEN_RE.test(value)) {
    return { ok: false, error: "Не похоже на токен. Он выглядит так: 123456789:AAF… — скопируйте целиком из @BotFather" };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${value}/getMe`, {
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json();
    if (!data.ok) {
      return { ok: false, error: data.description === "Unauthorized"
        ? "Telegram не принял токен: такого бота нет или токен отозван"
        : `Telegram: ${data.description}` };
    }
    return { ok: true, username: data.result.username, name: data.result.first_name, id: data.result.id };
  } catch (e) {
    const err = e as Error;
    return {
      ok: false,
      error: err.name === "TimeoutError"
        ? "Telegram не ответил за 15 секунд — попробуйте ещё раз"
        : `Не удалось связаться с Telegram: ${err.message}`,
    };
  }
}

// Токен спрашивают на каждой отправке — держим короткий кэш, свой на каждого бота
const CACHE_TTL_MS = 15_000;
const cache = new Map<string, { token: string; loadedAt: number }>();

/**
 * Токен бота: из его настроек, иначе — для клубного — из окружения.
 * Пустой botId означает «клубный бот».
 */
export async function getBotToken(botId = ""): Promise<string> {
  const key = botId || "primary";
  const hit = cache.get(key);
  if (hit && Date.now() - hit.loadedAt < CACHE_TTL_MS) return hit.token;

  const envToken = (process.env.BOT_TOKEN || "").trim();
  try {
    const bot = botId
      ? await prisma.bot.findUnique({ where: { id: botId } })
      : await prisma.bot.findFirst({ where: { isPrimary: true } });
    const token = (bot?.token || "").trim() || (bot?.isPrimary !== false ? envToken : "");
    cache.set(key, { token, loadedAt: Date.now() });
    return token;
  } catch {
    // База недоступна — работаем на окружении, отправки не должны вставать
    return envToken;
  }
}

export function resetTokenCache(botId?: string) {
  if (botId) cache.delete(botId);
  else cache.clear();
}

/** Маска для показа в панели: сам токен наружу не отдаём */
export function maskToken(token: string): string {
  if (!token) return "";
  const parts = token.split(":");
  if (parts.length !== 2) return token.slice(0, 8) + "…";
  return `${parts[0]}:***${token.slice(-4)}`;
}
