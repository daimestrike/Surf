import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { denyUnlessSuperAdmin } from "@/lib/auth";
import { sendToTelegram } from "@/lib/tg-send";
import { formatMsk } from "@/lib/msk";
import { recordNotifyResult, explainTelegramError } from "@/lib/notify-manager";

/**
 * Отправляет тестовое сообщение получателю уведомлений.
 * Иначе ошибку в Telegram ID замечали только по тому, что заявки на оплату
 * и Квантум Кофе молча перестали приходить.
 */
export async function POST(req: NextRequest) {
  const denied = await denyUnlessSuperAdmin("Проверка уведомлений");
  if (denied) return denied;

  const body = await req.json().catch(() => ({}));

  // Проверяем конкретного бота: у каждого свой получатель уведомлений
  const bot = body.botId
    ? await prisma.bot.findUnique({ where: { id: String(body.botId) } })
    : await prisma.bot.findFirst({ where: { isPrimary: true } });

  if (!bot) return NextResponse.json({ error: "Бот не найден" }, { status: 404 });

  // Можно проверить ещё не сохранённый ID прямо из формы
  const chatId = String(body.managerTelegramId ?? bot.managerTelegramId ?? "").trim();

  if (!chatId) return NextResponse.json({ error: "Telegram ID менеджера не указан" }, { status: 400 });
  if (!/^\d+$/.test(chatId)) {
    return NextResponse.json({ error: "Telegram ID — это только цифры, без @ и без username" }, { status: 400 });
  }

  const result = await sendToTelegram(
    chatId,
    `🔔 <b>Проверка уведомлений</b>\n\nЕсли вы видите это сообщение — уведомления от бота «${bot.displayName}» настроены верно.\n\n${formatMsk(new Date())} МСК`,
    bot.id
  );

  // Итог проверки — это тот же признак доставки, что и у обычных уведомлений:
  // удачная проверка снимает предупреждение в настройках, неудачная его ставит
  if (!result.ok) {
    const error = explainTelegramError(result.error ?? "");
    await recordNotifyResult(bot.id, { ok: false, error, chatId });
    return NextResponse.json({ error }, { status: 502 });
  }

  await recordNotifyResult(bot.id, { ok: true, chatId });
  return NextResponse.json({ ok: true, chatId });
}
