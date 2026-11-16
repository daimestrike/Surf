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
  /** duplicate — этот Telegram уже у другой карточки: привязывать нечего, менеджеру — про дубль */
  kind: "bound" | "need_phone" | "request" | "none" | "duplicate";
  userId?: string;
  firstName?: string;
  /** Для duplicate: вторая карточка того же человека (из таблицы или по ссылке) */
  duplicate?: DuplicateCard;
}

export interface DuplicateCard { id: string; firstName: string; lastName: string | null }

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

const isUniqueClash = (e: unknown) => (e as { code?: string })?.code === "P2002";

/**
 * Привязываем настоящий ID к заранее заведённой карточке.
 *
 * Telegram ID уникален: у одного человека бывает две карточки — из таблицы
 * (с телефоном, без Telegram) и из одобренной заявки в боте (с Telegram, без
 * телефона). Раньше попытка отдать ID второй карточке падала на ограничении
 * базы, и вместе с ней останавливался весь бот. Теперь такую пару не
 * склеиваем сами — у обеих может быть история оплат, — а отдаём менеджеру
 * как дубль: в панели есть «Возможные дубли» с объединением.
 */
async function bindCard(
  card: { id: string; firstName: string; lastName: string | null; phone?: string | null },
  from: TgFrom,
  extra: { phone?: string | null; phoneDigits?: string } = {}
): Promise<BindResult> {
  const telegramId = String(from.id);
  const owner = await prisma.user.findUnique({ where: { telegramId }, select: { id: true, firstName: true } });
  if (owner && owner.id !== card.id) {
    return { kind: "duplicate", userId: owner.id, firstName: owner.firstName, duplicate: { id: card.id, firstName: card.firstName, lastName: card.lastName } };
  }
  try {
    const user = await prisma.user.update({
      where: { id: card.id },
      data: {
        telegramId,
        ...profileForCard(from, card),
        ...extra,
        inviteCode: null,
        source: "invite",
        status: "active",
      },
    });
    return { kind: "bound", userId: user.id, firstName: user.firstName };
  } catch (e) {
    // Гонка: ID занял параллельный запрос между проверкой и записью
    if (!isUniqueClash(e)) throw e;
    const taken = await prisma.user.findUnique({ where: { telegramId }, select: { id: true, firstName: true } });
    if (!taken) throw e;
    return { kind: "duplicate", userId: taken.id, firstName: taken.firstName, duplicate: { id: card.id, firstName: card.firstName, lastName: card.lastName } };
  }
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
  if (card) return bindCard(card, from);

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
  return bindCard(card, from);
}

/** Резидент поделился номером — ищем карточку, заведённую менеджером */
export async function handleSharedPhone(from: TgFrom, rawPhone: string): Promise<BindResult> {
  const digits = phoneDigits(rawPhone);
  if (!digits) return { kind: "none" };

  const card = await prisma.user.findFirst({
    where: { phoneDigits: digits, telegramId: null },
  });

  if (card) return bindCard(card, from, { phone: card.phone ?? rawPhone, phoneDigits: digits });

  // Телефона в списке нет — пусть решает менеджер, но заявка уже с номером
  await upsertJoinRequest(from, rawPhone);
  return { kind: "request" };
}

/**
 * Номер прислал тот, чей Telegram уже привязан к карточке. Сохраняем номер
 * в его карточку. Если тот же номер есть у другой, ещё не привязанной
 * карточки — это тот же человек, заведённый дважды: возвращаем её, чтобы
 * бот сказал менеджеру. Склеивает менеджер в панели — там видно, что
 * у какой карточки за плечами
 */
export async function saveKnownPhone(existingId: string, rawPhone: string): Promise<{ duplicate: DuplicateCard | null }> {
  const digits = phoneDigits(rawPhone);
  await prisma.user.update({ where: { id: existingId }, data: { phone: rawPhone, phoneDigits: digits } });
  if (!digits) return { duplicate: null };
  const other = await prisma.user.findFirst({
    where: { phoneDigits: digits, telegramId: null, isDuplicate: false, id: { not: existingId } },
    select: { id: true, firstName: true, lastName: true },
  });
  return { duplicate: other };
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
