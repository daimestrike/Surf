import { prisma } from "./prisma";
import { phoneDigits } from "./invite";
import { sendToTelegram } from "./tg-send";
import { parseModules } from "../bot/types";
import { findUnboundCardByUsername } from "./duplicates";

/**
 * Решение по заявке на доступ в клубного бота.
 *
 * Живёт отдельно от маршрута панели, потому что тем же самым занимается кнопка
 * в Telegram у менеджера: две копии этой логики неизбежно разъехались бы, а
 * ошибка здесь стоит дорого — человек либо не попадёт в клуб, либо получит
 * вторую карточку вместо уже заведённой.
 */

export interface ApproveResult {
  ok: boolean;
  /** Понятная причина отказа — её показываем менеджеру как есть */
  error?: string;
  user?: { id: string; firstName: string; lastName: string | null };
  /** Человек уже был резидентом: заявка просто закрыта */
  alreadyExisted?: boolean;
  /** Нашли заведённую карточку по телефону и заполнили её, а не создали новую */
  matchedCard?: boolean;
  /** Дошло ли до человека сообщение с кнопкой «Запустить бота» */
  notified?: boolean;
  notifyError?: string;
}

/** Кнопка под сообщением о допуске — её ловит клубный бот (club.ts) */
export const START_BUTTON_DATA = "club:start";

/**
 * Бот, в котором работает клуб. Кнопку «Запустить бота» ловит только он,
 * поэтому писать о допуске должен он, а не просто главный бот: если клуб
 * живёт в другом, человек получил бы сообщение от бота, которого не открывал.
 */
async function clubBotId(): Promise<string> {
  const bots = await prisma.bot.findMany({
    where: { enabled: true },
    orderBy: [{ isPrimary: "desc" }, { order: "asc" }],
    select: { id: true, modules: true },
  });
  return bots.find(b => parseModules(b.modules).includes("club"))?.id ?? "";
}

/**
 * «Впустить»: заполняет уже заведённую карточку (нашли по телефону) либо создаёт
 * новую. Настоящий Telegram ID в обоих случаях уже известен — вводить его руками
 * не нужно.
 */
export async function approveJoinRequest(
  id: string,
  /** botId — чьим именем писать человеку; пусто — клубный бот */
  opts: { userId?: string; botId?: string } = {}
): Promise<ApproveResult> {
  const request = await prisma.joinRequest.findUnique({ where: { id } });
  if (!request) return { ok: false, error: "Заявка не найдена" };

  const taken = await prisma.user.findUnique({ where: { telegramId: request.telegramId } });
  if (taken) {
    await prisma.joinRequest.update({ where: { id }, data: { status: "approved" } });
    return { ok: true, user: taken, alreadyExisted: true };
  }

  const digits = phoneDigits(request.phone);

  // Менеджер мог указать, к какой карточке привязать; иначе ищем по телефону,
  // потом по @username: у карточек из таблицы телефона часто нет, а ник есть
  const card =
    (opts.userId ? await prisma.user.findUnique({ where: { id: opts.userId } }) : null) ??
    (digits ? await prisma.user.findFirst({ where: { phoneDigits: digits, telegramId: null } }) : null) ??
    (await findUnboundCardByUsername(request.username));

  const common = {
    telegramId: request.telegramId,
    // @username меняется и нужен, чтобы упомянуть человека в чате — берём свежий
    username: request.username,
    status: "active",
    inviteCode: null,
  };

  const user = card
    ? await prisma.user.update({
        where: { id: card.id },
        data: {
          ...common,
          source: "invite",
          // Имя в карточке менеджер завёл из списка клуба — оно точнее, чем ник
          // в Telegram, поэтому его не трогаем
          firstName: card.firstName || request.firstName,
          lastName: card.lastName ?? request.lastName,
          // Телефон в карточке уже есть — он и был ключом, по которому нашли
          ...(card.phone ? {} : { phone: request.phone, phoneDigits: digits }),
        },
      })
    : await prisma.user.create({
        data: {
          ...common,
          source: "bot_request",
          firstName: request.firstName,
          lastName: request.lastName,
          ...(request.phone ? { phone: request.phone, phoneDigits: digits } : {}),
        },
      });

  await prisma.joinRequest.update({ where: { id }, data: { status: "approved" } });

  // Человек ждёт ответа в боте — сообщаем сразу и даём одну кнопку, которая
  // запускает бота так же, как /start: приветствие, меню и сценарий первого
  // входа. Раньше здесь было «Напишите мне», и меню человек не видел, пока сам
  // не догадывался что-нибудь написать
  const sent = await sendToTelegram(
    request.telegramId,
    `✅ <b>Доступ открыт</b>\n\nДобро пожаловать в «Квантум»! Нажмите кнопку ниже — откроется меню клуба.` +
    `\n\nЕсли кнопки не видно, отправьте /start.`,
    opts.botId || await clubBotId(),
    { inline_keyboard: [[{ text: "🚀 Запустить бота", callback_data: START_BUTTON_DATA }]] }
  );

  return { ok: true, user, matchedCard: !!card, notified: sent.ok, notifyError: sent.ok ? undefined : sent.error };
}

/**
 * Впустить в клуб человека, записанного гостем на открытое мероприятие.
 * Гость не может сам подать заявку — всё, что он пишет боту, уходит менеджеру
 * как вопрос гостя. Поэтому кнопка под его сообщением: заявку заводим из
 * гостевой записи (имя, @username, телефон) и сразу одобряем обычным путём —
 * с поиском заведённой карточки и сообщением «Доступ открыт».
 */
export async function admitGuest(telegramId: string, opts: { botId?: string } = {}): Promise<ApproveResult> {
  const guest = await prisma.eventGuest.findFirst({ where: { telegramId }, orderBy: { createdAt: "desc" } });
  if (!guest) return { ok: false, error: "Гость не найден" };
  const profile = {
    firstName: guest.firstName,
    lastName: guest.lastName,
    ...(guest.username ? { username: guest.username } : {}),
    ...(guest.phone ? { phone: guest.phone } : {}),
  };
  // Отклонённую раньше заявку тоже открываем: менеджер решил впустить сейчас
  const request = await prisma.joinRequest.upsert({
    where: { telegramId },
    update: { ...profile, status: "new" },
    create: { telegramId, ...profile, status: "new" },
  });
  return approveJoinRequest(request.id, opts);
}

export async function rejectJoinRequest(id: string): Promise<{ ok: boolean; error?: string }> {
  const request = await prisma.joinRequest.findUnique({ where: { id } });
  if (!request) return { ok: false, error: "Заявка не найдена" };

  await prisma.joinRequest.update({ where: { id }, data: { status: "rejected" } });
  return { ok: true };
}
