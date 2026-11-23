import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { denyUnlessSuperAdmin } from "@/lib/auth";
import { sendToTelegram } from "@/lib/tg-send";
import { formatMsk } from "@/lib/msk";
import { recordNotifyResult, explainTelegramError, parseManagerIds } from "@/lib/notify-manager";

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

  // Можно проверить ещё не сохранённые ID прямо из формы. Получателей может
  // быть несколько — проверяем каждого
  const raw = String(body.managerTelegramId ?? bot.managerTelegramId ?? "").trim();
  if (!raw) return NextResponse.json({ error: "Telegram ID менеджера не указан" }, { status: 400 });
  if (raw.split(/[\s,;]+/).filter(Boolean).some(p => !/^\d{3,20}$/.test(p))) {
    return NextResponse.json({ error: "Telegram ID — это только цифры, без @ и без username. Несколько — через запятую" }, { status: 400 });
  }
  const ids = parseManagerIds(raw);

  const failed: string[] = [];
  for (const chatId of ids) {
    const result = await sendToTelegram(
      chatId,
      `🔔 <b>Проверка уведомлений</b>\n\nЕсли вы видите это сообщение — уведомления от бота «${bot.displayName}» настроены верно.\n\n${formatMsk(new Date())} МСК`,
      bot.id
    );
    if (!result.ok) {
      const reason = explainTelegramError(result.error ?? "");
      failed.push(ids.length > 1 ? `${chatId}: ${reason}` : reason);
    }
  }

  // Итог проверки — это тот же признак доставки, что и у обычных уведомлений:
  // удачная проверка снимает предупреждение в настройках, неудачная его ставит
  if (failed.length) {
    const error = failed.join("\n");
    await recordNotifyResult(bot.id, { ok: false, error, chatId: ids[0] });
    return NextResponse.json({ error, delivered: ids.length - failed.length }, { status: 502 });
  }

  await recordNotifyResult(bot.id, { ok: true, chatId: ids[0] });
  return NextResponse.json({ ok: true, chatIds: ids });
}
