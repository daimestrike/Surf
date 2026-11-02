import { denyUnlessSection, getSession } from "@/lib/auth";
import { ownedVideo } from "@/lib/video-notes";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sendToTelegram, sendVideoToTelegram } from "@/lib/tg-send";
import { sanitizeTelegramHtml, isEmptyHtml } from "@/lib/tg-html";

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
  if (!dialog.user.telegramId) {
    return NextResponse.json({ error: "У резидента не указан Telegram ID" }, { status: 400 });
  }

  const bot = requestedBotId
    ? await prisma.bot.findUnique({ where: { id: String(requestedBotId) } })
    : await prisma.bot.findFirst({ where: { isPrimary: true } });
  if (!bot?.enabled) return NextResponse.json({ error: "Выберите включённого бота" }, { status: 400 });
  if (videoNoteId && (typeof videoNoteId !== "string" || !await ownedVideo(bot.id, videoNoteId))) return NextResponse.json({ error: "Кружок не найден у выбранного бота" }, { status: 400 });
  const outgoing = isEmptyHtml(clean) ? "" : `👤 <b>Менеджер:</b>\n\n${clean}`;
  const result = videoNoteId
    ? await sendVideoToTelegram(dialog.user.telegramId, videoNoteId, outgoing, bot.id)
    : await sendToTelegram(dialog.user.telegramId, outgoing, bot.id);
  const partial = "videoSent" in result && result.videoSent === true && !result.ok;
  if (!result.ok && !partial) return NextResponse.json({ error: result.error }, { status: 502 });
  const message = await prisma.dialogMessage.create({
    data: { dialogId, botId: bot.id, text: partial ? "" : clean, videoNoteId: videoNoteId || null, fromAdmin: true, fromBot: false },
  });
  await prisma.dialog.update({
    where: { id: dialogId },
    data: { status: "manager", adminId: session.id, updatedAt: new Date() },
  });
  if (partial) return NextResponse.json({ error: "Кружок доставлен. Отправьте оставшийся текст отдельно.", videoSent: true }, { status: 502 });
  return NextResponse.json(message);
}
