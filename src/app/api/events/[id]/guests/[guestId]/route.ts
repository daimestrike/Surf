import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { withEventSeats, ensureEventSeats, RegistrationError } from "@/lib/event-registration";

/** Гость подтверждён или, наоборот, переведён в ожидание оплаты */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string; guestId: string }> }) {
  const sectionDenied = await denyUnlessSection("events");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id: eventId, guestId } = await params;
  const guest = await prisma.eventGuest.findUnique({ where: { id: guestId }, include: { event: true } });
  if (!guest || guest.eventId !== eventId) {
    return NextResponse.json({ error: "Гость не найден" }, { status: 404 });
  }

  const body = await req.json().catch(() => ({}));
  const data: { status?: string; note?: string; attended?: boolean | null } = {};

  if (body.attended !== undefined) data.attended = body.attended === null ? null : body.attended === true;

  if (body.status !== undefined) {
    const status = body.status === "pending" ? "pending" : "paid";
    data.status = status;
  }
  if (body.note !== undefined) data.note = String(body.note).trim();

  let updated;
  try {
    updated = await withEventSeats(eventId, async (tx, event) => {
      const current = await tx.eventGuest.findUnique({ where: { id: guestId } });
      if (!current || current.eventId !== eventId) throw new RegistrationError("Гость не найден", 404);
      if (data.status === "paid" && current.status !== "paid") await ensureEventSeats(tx, event);
      return tx.eventGuest.update({ where: { id: guestId }, data });
    });
  } catch (error) {
    if (!(error instanceof RegistrationError)) throw error;
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  return NextResponse.json(updated);
}

/** Гостя удаляем насовсем: истории у него, в отличие от резидента, нет */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string; guestId: string }> }) {
  const sectionDenied = await denyUnlessSection("events");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id: eventId, guestId } = await params;
  const guest = await prisma.eventGuest.findUnique({ where: { id: guestId } });
  if (!guest || guest.eventId !== eventId) {
    return NextResponse.json({ error: "Гость не найден" }, { status: 404 });
  }

  await prisma.eventGuest.delete({ where: { id: guestId } });
  return NextResponse.json({ ok: true });
}
