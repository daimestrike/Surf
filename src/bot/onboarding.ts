import { Context, Markup } from "telegraf";
import { prisma } from "@/lib/prisma";
import { phoneDigits } from "@/lib/invite";
import { findUnboundCardByUsername } from "@/lib/duplicates";

/**
 * Как незнакомый человек становится резидентом.
 *
 * Telegram не позволяет боту найти пользователя по имени, телефону или
 * @username, поэтому настоящий ID появляется только когда человек сам коснулся
 * бота. Три пути, и ни в одном менеджер ID не вводит:
 *
 *   1. Персональная ссылка   t.me/<бот>?start=<код резидента>
 *   2. Общая ссылка клуба    t.me/<бот>?start=<код клуба>  → просим телефон
 *   3. Кнопка «Поделиться номером» → карточка находится по телефону
 *   4. @username совпал с карточкой из таблицы → привязываем молча. Без этого
 *      бот заводил вторую карточку, и в «Возможных дублях» копились пары
 *
 * Если ничего не совпало — заводим заявку с уже настоящим ID, чтобы менеджер
 * впустил человека одной кнопкой.
 */

type TgFrom = NonNullable<Context["from"]>;

export interface BindResult {
  kind: "bound" | "need_phone" | "request" | "none";
  userId?: string;
  firstName?: string;
}

/**
 * Что берём из Telegram при привязке к готовой карточке.
 *
 * Имя менеджер завёл из списка клуба — оно точнее, чем ник в Telegram
 * («Маша 🌸»), поэтому его не трогаем и подставляем только если пусто.
 * @username обновляем всегда: он нужен, чтобы упомянуть человека в чате,
 * и он меняется.
 */
function profileForCard(from: TgFrom, card: { firstName: string; lastName: string | null }) {
  return {
    firstName: card.firstName || from.first_name || "Резидент",
    lastName: card.lastName ?? from.last_name ?? null,
    username: from.username ?? null,
  };
}

/** Для новой карточки других данных, кроме телеграмных, нет */
function profileFrom(from: TgFrom) {
  return {
    firstName: from.first_name || "Резидент",
    lastName: from.last_name ?? null,
    username: from.username ?? null,
  };
}

/** Привязываем настоящий ID к заранее заведённой карточке */
async function bindCard(
  card: { id: string; firstName: string; lastName: string | null },
  from: TgFrom
) {
  return prisma.user.update({
    where: { id: card.id },
    data: {
      telegramId: String(from.id),
      ...profileForCard(from, card),
      inviteCode: null,
      source: "invite",
      status: "active",
    },
  });
}

/**
 * Разбираем /start <код>.
 * Персональный код привязывает карточку сразу, общий — просит телефон.
 */
export async function handleStartCode(from: TgFrom, code: string, joinCode: string): Promise<BindResult> {
  const clean = code.trim();
  if (!clean) return { kind: "none" };

  const card = await prisma.user.findFirst({
    where: { inviteCode: clean, telegramId: null },
  });
  if (card) {
    const user = await bindCard(card, from);
    return { kind: "bound", userId: user.id, firstName: user.firstName };
  }

  if (joinCode && joinCode === clean) {
    // Общая ссылка: кто именно пришёл — поймём по телефону
    return { kind: "need_phone" };
  }

  return { kind: "none" };
}

/** Человек написал боту впервые: его @username есть в карточке без Telegram ID */
export async function handleKnownUsername(from: TgFrom): Promise<BindResult> {
  const card = await findUnboundCardByUsername(from.username);
  if (!card) return { kind: "none" };
  const user = await bindCard(card, from);
  return { kind: "bound", userId: user.id, firstName: user.firstName };
}

/** Резидент поделился номером — ищем карточку, заведённую менеджером */
export async function handleSharedPhone(from: TgFrom, rawPhone: string): Promise<BindResult> {
  const digits = phoneDigits(rawPhone);
  if (!digits) return { kind: "none" };

  const card = await prisma.user.findFirst({
    where: { phoneDigits: digits, telegramId: null },
  });

  if (card) {
    const user = await prisma.user.update({
      where: { id: card.id },
      data: {
        telegramId: String(from.id),
        ...profileForCard(from, card),
        phone: card.phone ?? rawPhone,
        phoneDigits: digits,
        inviteCode: null,
        source: "invite",
        status: "active",
      },
    });
    return { kind: "bound", userId: user.id, firstName: user.firstName };
  }

  // Телефона в списке нет — пусть решает менеджер, но заявка уже с номером
  await upsertJoinRequest(from, rawPhone);
  return { kind: "request" };
}

/** Заявка от того, кого нет ни в списке, ни по ссылке */
export async function upsertJoinRequest(from: TgFrom, phone?: string) {
  const telegramId = String(from.id);
  const data = {
    ...profileFrom(from),
    ...(phone ? { phone } : {}),
  };

  return prisma.joinRequest.upsert({
    where: { telegramId },
    // Повторное обращение не плодит заявки и не воскрешает отклонённую
    update: data,
    create: { telegramId, ...data, status: "new" },
  });
}

/** Клавиатура с запросом номера — единственный способ узнать телефон в боте */
export const phoneKeyboard = Markup.keyboard([
  [Markup.button.contactRequest("📱 Поделиться номером")],
]).resize();
