import { denyUnlessSection, getSession, denyUnlessSuperAdmin } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isHttpUrl, emptyToNull } from "@/lib/user-input";

export async function GET() {
  const sectionDenied = await denyUnlessSection("media");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const photos = await prisma.eventPhoto.findMany({
    include: { event: true },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json(photos);
}

export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("media");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const albumUrl = String(body.albumUrl ?? "").trim();

  if (!body.eventId) return NextResponse.json({ error: "Выберите мероприятие" }, { status: 400 });

  // Ссылка уходит в Telegram как url-кнопка: кривой адрес рушит всё сообщение,
  // и альбом у резидента просто не открывается
  if (!isHttpUrl(albumUrl)) {
    return NextResponse.json(
      { error: "Ссылка должна начинаться с http:// или https:// — Telegram не примет ни file ID, ни адрес без протокола" },
      { status: 400 }
    );
  }

  const event = await prisma.event.findUnique({ where: { id: body.eventId } });
  if (!event) return NextResponse.json({ error: "Мероприятие не найдено" }, { status: 400 });

  const photo = await prisma.eventPhoto.create({
    // Обложка необязательна: без неё в панели рисуется запасная плашка
    data: { eventId: event.id, albumUrl, coverUrl: emptyToNull(body.coverUrl) },
    include: { event: true },
  });

  return NextResponse.json(photo, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("media");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const { id, showInBot } = body;
  if (!id) return NextResponse.json({ error: "Не указан альбом" }, { status: 400 });

  const existing = await prisma.eventPhoto.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: "Альбом не найден" }, { status: 404 });

  // Переключатель видимости и смена обложки ходят одним и тем же PATCH, поэтому
  // трогаем только те поля, которые действительно пришли: иначе смена обложки
  // сбрасывала бы showInBot в false
  const data: { showInBot?: boolean; coverUrl?: string | null } = {};
  if ("showInBot" in body) data.showInBot = !!showInBot;
  if ("coverUrl" in body) data.coverUrl = emptyToNull(body.coverUrl);

  const photo = await prisma.eventPhoto.update({
    where: { id },
    data,
    include: { event: true },
  });

  return NextResponse.json(photo);
}

export async function DELETE(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("media");
  if (sectionDenied) return sectionDenied;
  const denied = await denyUnlessSuperAdmin("Удаление альбомов");
  if (denied) return denied;

  const { id } = await req.json();
  if (!id) return NextResponse.json({ error: "Не указан альбом" }, { status: 400 });

  const existing = await prisma.eventPhoto.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: "Альбом не найден" }, { status: 404 });

  await prisma.eventPhoto.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
