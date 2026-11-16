import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { normalizeUsername, normalizeTelegramId, emptyToNull, normalizeStatus } from "@/lib/user-input";
import { makeInviteCode, phoneDigits } from "@/lib/invite";
import { LEGAL_TYPES, moveUser } from "@/lib/pipeline";
import { parseDayInput } from "@/lib/msk";
import { adminNameOf } from "@/lib/admin-name";
import { extendMembership } from "@/lib/membership-ops";
import { addUserToGroup } from "@/lib/club-groups";
import { birthdayFromInput, BIRTHDAY_ERROR } from "@/lib/birthday";

export async function GET(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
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
      registrations: session.sections.includes("events") ? { include: { event: true } } : false,
      payments: true,
      networkingProfile: true,
    },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json(users);
}

/**
 * Новая карточка — одним запросом.
 *
 * Раньше добавление резидента было четырьмя шагами в разных местах: форма на
 * два десятка полей, потом «Завести членство» в карточке, потом группа и этап
 * в блоке «Путь в клубе». Теперь форма быстрого добавления присылает всё сразу:
 * человека, тариф, группу и «новичок ли он», а сервер раскладывает это теми же
 * функциями, что и отдельные кнопки. Всё необязательное, кроме имени.
 *
 * Сначала проверяем всё, что может не сойтись (дубль, тариф, группа), и только
 * потом пишем: иначе при ошибке в тарифе осталась бы карточка без членства.
 */
export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();

  // Telegram ID необязателен: узнать его по имени или телефону нельзя, поэтому
  // карточка заводится без него, а бот подставит настоящий ID сам — по
  // ссылке-приглашению или по номеру телефона
  const telegramId = normalizeTelegramId(body.telegramId);
  const firstName = String(body.firstName ?? "").trim();
  const phone = emptyToNull(body.phone);
  const username = normalizeUsername(body.username);
  const isStaff = body.isStaff === true;

  if (!firstName) return NextResponse.json({ error: "Укажите имя" }, { status: 400 });

  // В ответе на дубль — id найденной карточки: форма предложит открыть её,
  // а не заводить второго такого же человека
  const duplicate = (text: string, u: { id: string; firstName: string; lastName: string | null }) =>
    NextResponse.json({ error: `${text}: ${u.firstName} ${u.lastName ?? ""}`.trim(), existingId: u.id }, { status: 409 });

  if (telegramId) {
    // Раньше дубль ID падал с 500, а форма показывала «сохранено»
    const existing = await prisma.user.findUnique({ where: { telegramId } });
    if (existing) return duplicate(`Резидент с Telegram ID ${telegramId} уже есть`, existing);
  }

  const digits = phoneDigits(phone);
  if (digits) {
    const samePhone = await prisma.user.findFirst({ where: { phoneDigits: digits } });
    if (samePhone) return duplicate("Резидент с таким телефоном уже есть", samePhone);
  }

  if (username) {
    const sameNick = await prisma.user.findFirst({ where: { username } });
    if (sameNick) return duplicate(`Резидент с ником @${username} уже есть`, sameNick);
  }

  const birthday = birthdayFromInput(body.birthday);
  if (birthday === false) return NextResponse.json({ error: BIRTHDAY_ERROR }, { status: 400 });

  const joinedAt = parseDayInput(body.joinedAt);
  if (joinedAt === false) return NextResponse.json({ error: "Дата вступления: укажите дату или оставьте пустой" }, { status: 400 });

  // Членство и группы — только у резидентов: сотруднику их не заводят
  const membership = !isStaff && body.membership && typeof body.membership === "object" ? body.membership : null;
  const months = membership ? Number(membership.months) : 0;
  if (membership && (!Number.isInteger(months) || months < 1 || months > 60)) {
    return NextResponse.json({ error: "Членство можно завести на срок от 1 до 60 месяцев" }, { status: 400 });
  }
  let tariffId: string | null = null;
  if (membership?.tariffId) {
    const tariff = await prisma.tariff.findUnique({ where: { id: String(membership.tariffId) }, select: { id: true } });
    if (!tariff) return NextResponse.json({ error: "Тариф не найден" }, { status: 400 });
    tariffId = tariff.id;
  }

  const groupIds = !isStaff && Array.isArray(body.groupIds)
    ? [...new Set((body.groupIds as unknown[]).map(g => String(g ?? "").trim()).filter(Boolean))]
    : [];
  if (groupIds.length) {
    const groups = await prisma.clubGroup.findMany({ where: { id: { in: groupIds } }, select: { id: true, isActive: true } });
    if (groups.length !== groupIds.length || groups.some(g => !g.isActive)) {
      return NextResponse.json({ error: "Группа не найдена или выключена — обновите страницу" }, { status: 400 });
    }
  }

  const user = await prisma.user.create({
    data: {
      telegramId,
      username,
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
      birthday,
      isStaff,
      isModerator: body.isModerator === true,
      legalType: LEGAL_TYPES.some(t => t.key === body.legalType) ? body.legalType : null,
      legalName: emptyToNull(body.legalName),
      inn: emptyToNull(body.inn),
      requisites: String(body.requisites ?? "").trim(),
      joinedAt,
      // Карточка, заведённая руками, по умолчанию уже в клубе, без стадии
      // внедрения: чаще всего это старые резиденты из списка. Новичка форма
      // помечает отдельно — его переводим во внедрение ниже
      stage: "active",
      // Карточке без ID сразу даём персональный код — менеджеру остаётся
      // отправить ссылку
      ...(telegramId ? {} : { inviteCode: makeInviteCode(), invitedAt: new Date() }),
    },
  });

  const by = await adminNameOf(session);

  if (membership) {
    const amount = Number.isFinite(Number(membership.amount)) ? Math.max(0, Math.round(Number(membership.amount))) : 0;
    await extendMembership(user.id, { months, tariffId, amount, note: "при добавлении резидента", adminName: by });
  }
  for (const groupId of groupIds) await addUserToGroup(user.id, groupId, by);

  // Внедрение — тем же переводом, что на доске: он ставит срок и заводит задачи
  if (!isStaff && body.newcomer === true) {
    const moved = await moveUser(user.id, "onboarding", { adminName: by, note: "новый резидент" });
    if (!moved.ok) return NextResponse.json({ ...user, warning: moved.error }, { status: 201 });
  }

  return NextResponse.json(user, { status: 201 });
}
