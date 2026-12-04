import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { formatMsk } from "@/lib/msk";
import { seatsLeft, priceLabel } from "@/lib/event-input";
import { countTakenSeats } from "@/lib/seats";
import { sendToTelegram, sendPhotoToTelegram } from "@/lib/tg-send";
import { uploadPath, isUploadedImage } from "@/lib/uploads";
import { existsSync } from "fs";
import { notifyApp } from "@/lib/mobile/notify";

/** Обложка для отправки: внешняя ссылка или путь к нашему файлу на диске */
function coverSource(imageUrl: string | null): { url?: string; path?: string } | null {
  if (!imageUrl) return null;
  if (/^https?:\/\//i.test(imageUrl)) return { url: imageUrl };
  if (isUploadedImage(imageUrl)) {
    const file = uploadPath(imageUrl.replace("/api/payment-image/", ""));
    if (file && existsSync(file)) return { path: file };
  }
  return null;
}

/** Экранируем всё, что пришло от админа: одна «&» или «<» ломает разбор HTML в Telegram */
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("events");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const { chatId } = await req.json();
  if (!chatId) return NextResponse.json({ error: "Не выбрана группа" }, { status: 400 });

  const event = await prisma.event.findUnique({
    where: { id },
    include: { category: true },
  });
  if (!event) return NextResponse.json({ error: "Мероприятие не найдено" }, { status: 404 });

  const date = formatMsk(event.date, { day: "numeric", month: "long" });

  // Гости считаются наравне с резидентами: в анонсе важно фактическое число мест
  const paid = await countTakenSeats(id);
  const left = seatsLeft(event.maxParticipants, paid);

  let text = `📣 <b>${esc(event.title)}</b>\n\n`;
  if (event.description) text += `${esc(event.description)}\n\n`;
  text += `📅 <b>Дата:</b> ${date}\n`;
  if (event.location) text += `📍 <b>Место:</b> ${esc(event.location)}\n`;
  if (left === null) {
    text += `👥 <b>Участников:</b> ${paid}`;
  } else {
    text += `👥 <b>Участников:</b> ${paid} / ${event.maxParticipants}`;
    text += left > 0 ? ` (свободно ${left} мест)` : ` — <b>мест нет</b>`;
  }
  text += `\n🎟 <b>Стоимость:</b> ${esc(priceLabel(event))}`;

  if (event.isFree) {
    text += `\n\nЗаписаться можно в боте`;
  } else if (event.paymentLink) {
    text += `\n\n💳 <a href="${esc(event.paymentLink)}">Оплатить участие</a>`;
  } else if (event.paymentImage) {
    // Реквизиты картинкой отправляет бот лично — в группу их не дублируем
    text += `\n\n💳 Реквизиты для оплаты — в боте, в карточке мероприятия`;
  }

  // Обложку отправляем вместе с анонсом: файл с диска умеет отдать только
  // процесс бота, поэтому путь к нему идёт через мост
  const cover = coverSource(event.imageUrl);
  const result = cover
    ? await sendPhotoToTelegram(chatId, cover, text)
    : await sendToTelegram(chatId, text);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 502 });

  // Анонс в группах — заодно уведомление всем в приложении. Анонсируют часто
  // в несколько групп подряд: ключ не даст прислать его дважды
  const members = await prisma.user.findMany({ where: { status: "active", stage: { not: "left" }, isDuplicate: false }, select: { id: true } });
  await notifyApp(members.map(m => m.id), {
    kind: "news",
    title: `Новое мероприятие: ${event.title}`,
    body: `${formatMsk(event.date, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}${event.location ? ` · ${event.location}` : ""}`,
    link: `event:${id}`,
    dedupeKey: `announce:${id}`,
  });

  return NextResponse.json({ ok: true });
}
