import { denyUnlessSection, getSession } from "@/lib/auth";
import { ownedVideo } from "@/lib/video-notes";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sendToTelegram, sendVideoToTelegram } from "@/lib/tg-send";
import { sanitizeTelegramHtml, isEmptyHtml } from "@/lib/tg-html";
import { usesApp } from "@/lib/mobile/presence";
import { notifyApp } from "@/lib/mobile/notify";

export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("dialogs");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { dialogId, text, botId: requestedBotId, videoNoteId } = await req.json();
  // Менеджер пишет в редакторе с форматированием — приводим к тому, что примет
  // Telegram. Раньше экранировалось всё подряд, и напечатанные теги уходили
  // резиденту как текст.
  const clean = sanitizeTelegramHtml(String(text ?? ""));
  if (!dialogId || (isEmptyHtml(clean) && !videoNoteId)) {
    return NextResponse.json({ error: "Пустое сообщение" }, { status: 400 });
  }

  const dialog = await prisma.dialog.findUnique({
    where: { id: dialogId },
    include: { user: true },
  });

  if (!dialog) return NextResponse.json({ error: "Диалог не найден" }, { status: 404 });

  // Ответ видят в приложении — оно читает эту же переписку. Telegram — второй
  // канал: у резидента из приложения его может не быть вовсе
  const telegramId = dialog.user.telegramId;
  const inApp = await usesApp(dialog.user.id);
  if (!telegramId && !inApp) {
    return NextResponse.json({ error: "У резидента нет ни Telegram, ни приложения клуба — ответить некуда" }, { status: 400 });
  }
  if (videoNoteId && !telegramId) {
    return NextResponse.json({ error: "Кружки доставляются только в Telegram, а резидент пишет из приложения. Отправьте текст" }, { status: 400 });
  }

  const bot = requestedBotId
    ? await prisma.bot.findUnique({ where: { id: String(requestedBotId) } })
    : await prisma.bot.findFirst({ where: { isPrimary: true } });
  if (telegramId && !bot?.enabled && !inApp) return NextResponse.json({ error: "Выберите включённого бота" }, { status: 400 });
  if (videoNoteId && (typeof videoNoteId !== "string" || !bot || !await ownedVideo(bot.id, videoNoteId))) return NextResponse.json({ error: "Кружок не найден у выбранного бота" }, { status: 400 });

  let partial = false;
  let telegramError: string | null = null;
  if (telegramId && bot?.enabled) {
    const outgoing = isEmptyHtml(clean) ? "" : `👤 <b>Менеджер:</b>\n\n${clean}`;
    const result = videoNoteId
      ? await sendVideoToTelegram(telegramId, videoNoteId, outgoing, bot.id)
      : await sendToTelegram(telegramId, outgoing, bot.id);
    partial = "videoSent" in result && result.videoSent === true && !result.ok;
    if (!result.ok && !partial) {
      // В приложении ответ всё равно увидят — не теряем его из-за Telegram
      if (!inApp) return NextResponse.json({ error: result.error }, { status: 502 });
      telegramError = result.error ?? "Telegram не принял сообщение";
    }
  }
  const message = await prisma.dialogMessage.create({
    data: { dialogId, botId: bot?.id ?? "", text: partial ? "" : clean, videoNoteId: videoNoteId || null, fromAdmin: true, fromBot: false },
  });
  await prisma.dialog.update({
    where: { id: dialogId },
    data: { status: "manager", adminId: session.id, updatedAt: new Date() },
  });
  if (inApp && !partial) {
    await notifyApp(dialog.user.id, { kind: "chat", title: "Менеджер клуба", body: isEmptyHtml(clean) ? "Новое сообщение" : clean, link: "chat" });
  }
  if (partial) return NextResponse.json({ error: "Кружок доставлен. Отправьте оставшийся текст отдельно.", videoSent: true }, { status: 502 });
  if (telegramError) console.warn(`[dialogs] ответ виден только в приложении: ${telegramError}`);
  return NextResponse.json({ ...message, deliveredTo: { app: inApp, telegram: !!telegramId && !telegramError } });
}
