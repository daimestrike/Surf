import { randomInt } from "crypto";

/**
 * Приглашения резидентов.
 *
 * Telegram ID нельзя узнать ни по имени, ни по телефону, ни по @username —
 * в Bot API такого метода нет (getChat по «@user» и по номеру отвечает
 * «chat not found»). Значит, резидент должен один раз коснуться бота сам.
 * Делаем это касание незаметным: менеджер заводит карточку по имени и телефону,
 * а бот подставляет настоящий ID, когда человек открывает ссылку или делится
 * номером.
 */

/** Без похожих символов: код диктуют голосом и переписывают с экрана */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Код для ссылки t.me/<бот>?start=<код>. Telegram разрешает A-Z a-z 0-9 _ - */
export function makeInviteCode(length = 8): string {
  let code = "";
  for (let i = 0; i < length; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

/**
 * Телефон к одному виду — только цифры, российские номера к формату 7XXXXXXXXXX.
 * «+7 900 123-45-67», «8 (900) 1234567» и «79001234567» должны совпасть.
 */
export function phoneDigits(raw: string | null | undefined): string | null {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.length < 10) return null;

  if (digits.length === 11 && digits.startsWith("8")) return "7" + digits.slice(1);
  if (digits.length === 10) return "7" + digits;
  return digits;
}

/** Ссылка-приглашение. Без имени бота собрать её нельзя */
export function inviteLink(botUsername: string, code: string): string | null {
  const bot = botUsername.replace(/^@/, "").trim();
  if (!bot || !code) return null;
  return `https://t.me/${bot}?start=${code}`;
}

/** Резидент ещё не подтвердил себя в боте */
export function isPending(user: { telegramId: string | null }): boolean {
  return !user.telegramId;
}
