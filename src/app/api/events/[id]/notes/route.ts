import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { adminNameOf } from "@/lib/admin-name";

/**
 * Заметки сотрудников об участниках мероприятия.
 *
 * Лента общая для резидентов и гостей: привязка либо к записи (registrationId),
 * либо к гостю (guestId). Автор и время пишутся сами — менеджер только печатает
 * текст, а следующий видит, кто и когда это заметил.
 */

const MAX_TEXT = 2000;

/** GET — все заметки мероприятия, сгруппированные вызывающим по участнику */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("events");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const notes = await prisma.eventNote.findMany({
    where: { eventId: id },
    orderBy: { createdAt: "asc" },
  });
  return NextResponse.json(notes);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("events");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const text = String(body.text ?? "").trim().slice(0, MAX_TEXT);
  const registrationId = body.registrationId ? String(body.registrationId) : null;
  const guestId = body.guestId ? String(body.guestId) : null;

  if (!text) return NextResponse.json({ error: "Заметка пустая" }, { status: 400 });
  if (!registrationId && !guestId) return NextResponse.json({ error: "Не указан участник" }, { status: 400 });

  // Участник должен быть именно этого мероприятия: id приходит из браузера
  if (registrationId) {
    const reg = await prisma.eventRegistration.findUnique({ where: { id: registrationId }, select: { eventId: true } });
    if (reg?.eventId !== id) return NextResponse.json({ error: "Участник не найден" }, { status: 404 });
  } else {
    const guest = await prisma.eventGuest.findUnique({ where: { id: guestId! }, select: { eventId: true } });
    if (guest?.eventId !== id) return NextResponse.json({ error: "Гость не найден" }, { status: 404 });
  }

  const note = await prisma.eventNote.create({
    data: { eventId: id, registrationId, guestId, text, adminName: await adminNameOf(session) },
  });
  return NextResponse.json(note, { status: 201 });
}

/** DELETE ?noteId= — убрать свою ошибку или устаревшую заметку */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("events");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const noteId = req.nextUrl.searchParams.get("noteId") ?? "";
  const note = await prisma.eventNote.findUnique({ where: { id: noteId }, select: { eventId: true } });
  if (!note || note.eventId !== id) return NextResponse.json({ error: "Заметка не найдена" }, { status: 404 });

  await prisma.eventNote.delete({ where: { id: noteId } });
  return NextResponse.json({ ok: true });
}
