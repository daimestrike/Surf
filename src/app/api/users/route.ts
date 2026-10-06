import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { normalizeUsername, normalizeTelegramId, emptyToNull, normalizeStatus } from "@/lib/user-input";
import { makeInviteCode, phoneDigits } from "@/lib/invite";
import { LEGAL_TYPES } from "@/lib/pipeline";

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const search = searchParams.get("search") || "";

  const users = await prisma.user.findMany({
    where: search
      ? {
          OR: [
            { firstName: { contains: search } },
            { lastName: { contains: search } },
            { username: { contains: search } },
            { telegramId: { contains: search } },
          ],
        }
      : undefined,
    include: {
      registrations: { include: { event: true } },
      payments: true,
      networkingProfile: true,
    },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json(users);
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();

  // Telegram ID необязателен: узнать его по имени или телефону нельзя, поэтому
  // карточка заводится без него, а бот подставит настоящий ID сам — по
  // ссылке-приглашению или по номеру телефона
  const telegramId = normalizeTelegramId(body.telegramId);
  const firstName = String(body.firstName ?? "").trim();
  const phone = emptyToNull(body.phone);

  if (!firstName) return NextResponse.json({ error: "Укажите имя" }, { status: 400 });

  if (telegramId) {
    // Раньше дубль ID падал с 500, а форма показывала «сохранено»
    const existing = await prisma.user.findUnique({ where: { telegramId } });
    if (existing) {
      return NextResponse.json(
        { error: `Резидент с Telegram ID ${telegramId} уже есть: ${existing.firstName} ${existing.lastName ?? ""}`.trim() },
        { status: 409 }
      );
    }
  }

  const digits = phoneDigits(phone);
  if (digits) {
    const samePhone = await prisma.user.findFirst({ where: { phoneDigits: digits } });
    if (samePhone) {
      return NextResponse.json(
        { error: `Резидент с таким телефоном уже есть: ${samePhone.firstName} ${samePhone.lastName ?? ""}`.trim() },
        { status: 409 }
      );
    }
  }

  const user = await prisma.user.create({
    data: {
      telegramId,
      username: normalizeUsername(body.username),
      firstName,
      lastName: emptyToNull(body.lastName),
      phone,
      phoneDigits: digits,
      status: normalizeStatus(body.status) ?? "active",
      bizField: emptyToNull(body.bizField),
      bizDescription: emptyToNull(body.bizDescription),
      about: emptyToNull(body.about),
      internalNote: emptyToNull(body.internalNote),
      notes: emptyToNull(body.notes),
      isStaff: body.isStaff === true,
      isModerator: body.isModerator === true,
      legalType: LEGAL_TYPES.some(t => t.key === body.legalType) ? body.legalType : null,
      legalName: emptyToNull(body.legalName),
      inn: emptyToNull(body.inn),
      requisites: String(body.requisites ?? "").trim(),
      // Карточка, заведённая руками, — уже в клубе, без стадии внедрения:
      // это старые резиденты из списка, а не новички
      stage: "active",
      // Карточке без ID сразу даём персональный код — менеджеру остаётся
      // отправить ссылку
      ...(telegramId ? {} : { inviteCode: makeInviteCode(), invitedAt: new Date() }),
    },
  });

  return NextResponse.json(user, { status: 201 });
}
