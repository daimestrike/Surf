import { denyUnlessSection, getSession } from "@/lib/auth";
import { ownedVideo } from "@/lib/video-notes";
import { NextRequest, NextResponse } from "next/server";
import { validateImages } from "@/lib/broadcast-images";
import { isUploadedImage } from "@/lib/uploads";
import { isHttpUrl } from "@/lib/user-input";
import { prisma } from "@/lib/prisma";
import { getNextRun, parseMskInput, executeBroadcast } from "@/lib/broadcast-engine";
import { sanitizeTelegramHtml, isEmptyHtml } from "@/lib/tg-html";
import { checkBroadcastButtons } from "@/lib/broadcast-buttons-check";

export async function GET() {
  const sectionDenied = await denyUnlessSection("broadcasts");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const broadcasts = await prisma.broadcast.findMany({
    include: {
      recipients: { include: { user: { select: { firstName: true, lastName: true, telegramId: true } } } },
      _count: { select: { logs: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json(broadcasts);
}

export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("broadcasts");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const {
    name, message, recipientType, scheduleType,
    scheduledAt, recurringCron, recurringDesc, triggerType,
    selectedUserIds = [], customTelegramIds = [],
    groupChatId = "",
  } = body;

  // Текст пишет менеджер в редакторе — приводим к разметке, которую примет
  // Telegram, иначе одна сломанная пара тегов отменит всю рассылку
  const safeMessage = sanitizeTelegramHtml(String(message ?? ""));
  const checked = validateImages(body.images, url => isUploadedImage(url) || isHttpUrl(url));
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
  if (checked.images.length > 0 && body.videoNoteId) {
    return NextResponse.json({ error: "Кружок и картинки в одной рассылке не отправить — выберите что-то одно" }, { status: 400 });
  }
  if (isEmptyHtml(safeMessage) && !body.videoNoteId && checked.images.length === 0) {
    return NextResponse.json({ error: "Текст рассылки пустой" }, { status: 400 });
  }

  const bot = body.botId
    ? await prisma.bot.findUnique({ where: { id: String(body.botId) } })
    : await prisma.bot.findFirst({ where: { isPrimary: true } });
  if (!bot?.enabled) return NextResponse.json({ error: "Выберите включённого бота" }, { status: 400 });
  if (body.videoNoteId && (typeof body.videoNoteId !== "string" || !await ownedVideo(bot.id, body.videoNoteId))) return NextResponse.json({ error: "Кружок не найден у выбранного бота" }, { status: 400 });

  // Кнопки под рассылкой: ссылка или действие бота клуба
  const buttons = await checkBroadcastButtons(body.buttons, bot.id);
  if ("error" in buttons) return NextResponse.json({ error: buttons.error }, { status: 400 });

  const eventId = body.eventId ? String(body.eventId) : null;
  if (eventId && !await prisma.event.findUnique({ where: { id: eventId }, select: { id: true } })) {
    return NextResponse.json({ error: "Мероприятие не найдено" }, { status: 400 });
  }
  if (recipientType === "event" && !eventId) {
    return NextResponse.json({ error: "Выберите мероприятие — кому из записавшихся отправлять" }, { status: 400 });
  }

  // Вычисляем nextRunAt. Время из datetime-local ("2026-06-10T12:00") трактуем как МСК.
  let nextRunAt: Date | null = null;
  if (scheduleType === "scheduled" && scheduledAt) {
    nextRunAt = parseMskInput(scheduledAt);
  } else if (scheduleType === "recurring" && recurringCron) {
    nextRunAt = getNextRun(recurringCron);
  }

  // "armed" — триггерная рассылка заряжена и ждёт события, планировщик её не трогает
  const status =
    scheduleType === "immediate" ? "running" :
    scheduleType === "trigger" ? "armed" : "scheduled";

  const broadcast = await prisma.broadcast.create({
    data: {
      name,
      message: safeMessage,
      botId: bot.id,
      videoNoteId: body.videoNoteId || null,
      images: JSON.stringify(checked.images),
      buttons: JSON.stringify(buttons.buttons),
      recipientType,
      groupChatId,
      eventId,
      scheduleType,
      status,
      scheduledAt: scheduleType === "scheduled" && scheduledAt ? parseMskInput(scheduledAt) : null,
      recurringCron: scheduleType === "recurring" ? recurringCron || null : null,
      recurringDesc: scheduleType === "recurring" ? recurringDesc || null : null,
      triggerType: scheduleType === "trigger" ? triggerType || null : null,
      nextRunAt,
      // Отметка старта — иначе сборщик зависших рассылок примет её за брошенную
      lastRunAt: scheduleType === "immediate" ? new Date() : null,
      recipients: {
        create: [
          ...selectedUserIds.map((id: string) => ({ userId: id })),
          ...customTelegramIds
            .filter((t: string) => t.trim())
            .map((t: string) => ({ customTelegramId: t.trim() })),
        ],
      },
    },
    include: { recipients: true },
  });

  // "Сразу" — значит сразу: отправляем в фоне, не заставляя админа ждать ответа
  // (рассылка уже создана в статусе running, повторный запуск её не подхватит).
  if (scheduleType === "immediate") {
    void executeBroadcast(broadcast.id, { claimed: true }).catch(e =>
      console.error(`[broadcast ${broadcast.id}]`, e)
    );
  }

  return NextResponse.json(broadcast, { status: 201 });
}
