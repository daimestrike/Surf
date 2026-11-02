import { denyUnlessSection, getSession, denyUnlessSuperAdmin } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { parseMskInput } from "@/lib/msk";
import { parseSeats, parsePrice } from "@/lib/event-input";
import { emptyToNull } from "@/lib/user-input";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("events");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const event = await prisma.event.findUnique({
    where: { id },
    include: {
      category: true,
      registrations: { include: { user: true } },
      photos: true,
    },
  });

  if (!event) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(event);
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("events");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const body = await req.json();

  // Время из формы — московское; частичный PATCH (например только showInBot) дату не трогает
  let date: Date | undefined;
  if (body.date) {
    date = parseMskInput(body.date);
    if (isNaN(date.getTime())) return NextResponse.json({ error: "Некорректная дата" }, { status: 400 });
  }

  let max: number | undefined;
  if (body.maxParticipants !== undefined) {
    const parsed = parseSeats(body.maxParticipants);
    if (parsed === null) {
      return NextResponse.json({ error: "Лимит мест — целое число больше нуля" }, { status: 400 });
    }
    max = parsed;
  }

  let price: number | undefined;
  if (body.price !== undefined) {
    const parsed = parsePrice(body.price);
    if (parsed === null) {
      return NextResponse.json({ error: "Стоимость — целое число рублей, не меньше нуля" }, { status: 400 });
    }
    price = parsed;
  }

  let categoryId: string | undefined;
  const categoryName = body.category !== undefined ? String(body.category).trim() : undefined;
  if (categoryName !== undefined) {
    if (!categoryName) return NextResponse.json({ error: "Укажите категорию" }, { status: 400 });
    let cat = await prisma.eventCategory.findUnique({ where: { name: categoryName } });
    if (!cat) cat = await prisma.eventCategory.create({ data: { name: categoryName } });
    categoryId = cat.id;
  }

  const event = await prisma.event.update({
    where: { id },
    data: {
      ...(categoryId ? { categoryId } : {}),
      title: body.title,
      description: body.description,
      date,
      location: body.location,
      maxParticipants: max,
      imageUrl: body.imageUrl !== undefined ? emptyToNull(body.imageUrl) : undefined,
      isFree: body.isFree,
      price: body.isFree ? 0 : price,
      // Переключили на бесплатное — старые реквизиты убираем, иначе бот
      // продолжил бы предлагать оплату
      paymentImage: body.isFree ? null : (body.paymentImage !== undefined ? emptyToNull(body.paymentImage) : undefined),
      paymentLink: body.isFree ? null : body.paymentLink,
      calendarLink: body.calendarLink,
      isThisWeek: body.isThisWeek,
      isThisMonth: body.isThisMonth,
      showInBot: body.showInBot,
      isActive: body.isActive,
    },
    include: { category: true },
  });

  return NextResponse.json(event);
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("events");
  if (sectionDenied) return sectionDenied;
  const denied = await denyUnlessSuperAdmin("Архивирование мероприятий");
  if (denied) return denied;

  const { id } = await params;
  await prisma.event.update({ where: { id }, data: { isActive: false } });
  return NextResponse.json({ ok: true });
}
