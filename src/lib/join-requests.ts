import { prisma } from "./prisma";
import { phoneDigits } from "./invite";
import { sendToTelegram } from "./tg-send";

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
}

/**
 * «Впустить»: заполняет уже заведённую карточку (нашли по телефону) либо создаёт
 * новую. Настоящий Telegram ID в обоих случаях уже известен — вводить его руками
 * не нужно.
 */
export async function approveJoinRequest(
  id: string,
  opts: { userId?: string } = {}
): Promise<ApproveResult> {
  const request = await prisma.joinRequest.findUnique({ where: { id } });
  if (!request) return { ok: false, error: "Заявка не найдена" };

  const taken = await prisma.user.findUnique({ where: { telegramId: request.telegramId } });
  if (taken) {
    await prisma.joinRequest.update({ where: { id }, data: { status: "approved" } });
    return { ok: true, user: taken, alreadyExisted: true };
  }

  const digits = phoneDigits(request.phone);

  // Менеджер мог указать, к какой карточке привязать; иначе ищем по телефону
  const card =
    (opts.userId ? await prisma.user.findUnique({ where: { id: opts.userId } }) : null) ??
    (digits ? await prisma.user.findFirst({ where: { phoneDigits: digits, telegramId: null } }) : null);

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

  // Человек ждёт ответа в боте — сообщаем сразу, а не при следующем его сообщении
  await sendToTelegram(
    request.telegramId,
    `✅ <b>Доступ открыт</b>\n\nДобро пожаловать в «Квантум»! Напишите мне — я подскажу по мероприятиям и всему остальному.`
  );

  return { ok: true, user, matchedCard: !!card };
}

export async function rejectJoinRequest(id: string): Promise<{ ok: boolean; error?: string }> {
  const request = await prisma.joinRequest.findUnique({ where: { id } });
  if (!request) return { ok: false, error: "Заявка не найдена" };

  await prisma.joinRequest.update({ where: { id }, data: { status: "rejected" } });
  return { ok: true };
}
