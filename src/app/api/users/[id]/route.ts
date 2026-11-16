import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { normalizeUsername, normalizeTelegramId, emptyToNull, normalizeStatus } from "@/lib/user-input";
import { makeInviteCode, phoneDigits } from "@/lib/invite";
import { LEGAL_TYPES } from "@/lib/pipeline";
import { birthdayFromInput, BIRTHDAY_ERROR } from "@/lib/birthday";

/**
 * Дата из формы: "" → null (очистить), "2026-09-15" → Date, мусор → false.
 * Хранится полднем по МСК, чтобы дата не уползала на сутки при показе
 */
function parseDateInput(v: unknown): Date | null | false {
  const s = String(v ?? "").trim();
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T12:00:00+03:00`);
  return Number.isNaN(d.getTime()) ? false : d;
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const user = await prisma.user.findUnique({
    where: { id },
    include: {
      registrations: session.sections.includes("events") ? { include: { event: true } } : false,
      payments: true,
      networkingProfile: true,
    },
  });

  if (!user) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(user);
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const body = await req.json();

  const data: Prisma.UserUpdateInput = {};

  if (body.firstName !== undefined) {
    const firstName = String(body.firstName).trim();
    if (!firstName) return NextResponse.json({ error: "Укажите имя" }, { status: 400 });
    data.firstName = firstName;
  }
  if (body.lastName !== undefined) data.lastName = emptyToNull(body.lastName);
  if (body.username !== undefined) data.username = normalizeUsername(body.username);
  if (body.phone !== undefined) {
    const phone = emptyToNull(body.phone);
    const digits = phoneDigits(phone);
    // Телефон — ключ, по которому резидент находит свою карточку в боте,
    // поэтому чужой занятый номер сюда пускать нельзя
    if (digits) {
      const other = await prisma.user.findFirst({ where: { phoneDigits: digits, id: { not: id } } });
      if (other) {
        return NextResponse.json(
          { error: `Этот телефон уже у резидента ${other.firstName} ${other.lastName ?? ""}`.trim() },
          { status: 409 }
        );
      }
    }
    data.phone = phone;
    data.phoneDigits = digits;
  }

  // Анкета резидента — основа подбора пар в Квантум Кофе.
  // internalNote видит только менеджер: в тексты знакомств оно не попадает
  for (const key of ["bizField", "bizDescription", "about", "internalNote", "notes"] as const) {
    if (body[key] !== undefined) data[key] = emptyToNull(body[key]);
  }

  if (body.birthday !== undefined) {
    const birthday = birthdayFromInput(body.birthday);
    if (birthday === false) return NextResponse.json({ error: BIRTHDAY_ERROR }, { status: 400 });
    data.birthday = birthday;
  }

  // Сотрудник клуба: тот же бот, но членство с него не спрашивают
  if (body.isStaff !== undefined) data.isStaff = body.isStaff === true;
  // Модератор — резидент с ролью: членство и напоминания у него остаются
  if (body.isModerator !== undefined) data.isModerator = body.isModerator === true;

  // Дата вступления — историческая правда, правится свободно
  if (body.joinedAt !== undefined) {
    const d = parseDateInput(body.joinedAt);
    if (d === false) return NextResponse.json({ error: "Дата вступления: укажите дату или оставьте пустой" }, { status: 400 });
    data.joinedAt = d;
  }

  // Дата выхода из формы — только уточнение у того, кто уже вышел. Сам выход
  // делается через CRM: он требует причину, закрывает доступ к боту, выводит
  // из групп и пишет историю. Дата не должна запускать всё это молча
  if (body.leftAt !== undefined) {
    const current = await prisma.user.findUnique({ where: { id }, select: { stage: true } });
    const d = parseDateInput(body.leftAt);
    if (d === false) return NextResponse.json({ error: "Дата выхода: укажите дату или оставьте пустой" }, { status: 400 });
    if (d && current?.stage !== "left") {
      return NextResponse.json(
        { error: "Чтобы отметить выход, переведите резидента в «Вышел» на карточке — там указывается причина. Здесь можно только уточнить дату уже вышедшего." },
        { status: 400 }
      );
    }
    // Очистить дату у вышедшего тоже нельзя: это вернуло бы его в клуб без перевода стадии
    if (!d && current?.stage === "left") {
      return NextResponse.json({ error: "Вернуть человека в клуб — через смену стадии, не через дату" }, { status: 400 });
    }
    // Задним числом — можно, наперёд — нет: выход в будущем это план, а не факт
    if (d && d.getTime() > Date.now() + 12 * 3_600_000) {
      return NextResponse.json({ error: "Дата выхода не может быть в будущем" }, { status: 400 });
    }
    if (d) data.leftAt = d;
  }

  // Юрлицо для договора — правится в карточке, стадия и группа идут через /api/pipeline
  for (const key of ["legalName", "inn"] as const) {
    if (body[key] !== undefined) data[key] = emptyToNull(body[key]);
  }
  if (body.requisites !== undefined) data.requisites = String(body.requisites ?? "").trim();
  if (body.legalType !== undefined) {
    data.legalType = LEGAL_TYPES.some(t => t.key === body.legalType) ? body.legalType : null;
  }

  if (body.status !== undefined) {
    const status = normalizeStatus(body.status);
    if (!status) return NextResponse.json({ error: "Неизвестный статус" }, { status: 400 });
    // Вышедшему доступ открывает только возврат в клуб: иначе этап остался бы
    // «вышел», а бот снова отвечал бы — человек ни в клубе, ни вне его
    if (status === "active") {
      const current = await prisma.user.findUnique({ where: { id }, select: { stage: true, status: true } });
      if (current?.stage === "left" && current.status !== "active") {
        return NextResponse.json(
          { error: "Человек вышел из клуба. Чтобы открыть доступ, верните его кнопкой «Вернуть в клуб» в блоке «Путь в клубе»." },
          { status: 400 }
        );
      }
    }
    data.status = status;
  }

  // Telegram ID раньше молча игнорировался — правка в форме не сохранялась
  if (body.telegramId !== undefined) {
    // Пустое значение допустимо: карточка ждёт, пока резидент подтвердит себя
    const telegramId = normalizeTelegramId(body.telegramId);

    if (!telegramId) {
      data.telegramId = null;
      const current = await prisma.user.findUnique({ where: { id }, select: { inviteCode: true } });
      if (!current?.inviteCode) {
        data.inviteCode = makeInviteCode();
        data.invitedAt = new Date();
      }
      const user = await prisma.user.update({ where: { id }, data });
      return NextResponse.json(user);
    }

    const other = await prisma.user.findUnique({ where: { telegramId } });
    if (other && other.id !== id) {
      return NextResponse.json(
        { error: `Telegram ID ${telegramId} уже занят: ${other.firstName} ${other.lastName ?? ""}`.trim() },
        { status: 409 }
      );
    }
    data.telegramId = telegramId;
    // ID появился — приглашение больше не нужно
    data.inviteCode = null;
  }

  const user = await prisma.user.update({ where: { id }, data });
  return NextResponse.json(user);
}

/**
 * Удаление карточки резидента.
 * Если за резидентом есть история (диалоги, записи, платежи, анкета) — не удаляем,
 * а возвращаем 409 с её составом: такую карточку следует блокировать, а не стирать.
 */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (session.role !== "super_admin") {
    return NextResponse.json(
      { error: "Удалять резидентов может только супер-администратор. Карточку можно заблокировать — доступ к боту закроется, история останется." },
      { status: 403 }
    );
  }

  const { id } = await params;

  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      status: true,
      networkingProfile: { select: { id: true } },
      _count: { select: { registrations: true, payments: true, dialogs: true, invoices: true } },
    },
  });
  if (!user) return NextResponse.json({ error: "Резидент не найден" }, { status: 404 });

  const history = {
    dialogs: user._count.dialogs,
    registrations: user._count.registrations,
    payments: user._count.payments,
    invoices: user._count.invoices,
    profile: !!user.networkingProfile,
  };
  const hasHistory =
    history.dialogs > 0 || history.registrations > 0 || history.payments > 0 || history.invoices > 0 || history.profile;

  if (hasHistory) {
    return NextResponse.json(
      {
        error: "У резидента есть история — карточку нельзя удалить без потери данных",
        history,
        canBlock: user.status !== "blocked",
      },
      { status: 409 }
    );
  }

  // Связи CRM чистим явно: каскад в базе есть не везде (таблицы на проде
  // создавались добавочной миграцией), а сироты в задачах и группах никому не нужны
  await prisma.$transaction([
    prisma.task.deleteMany({ where: { userId: id } }),
    prisma.groupMembership.deleteMany({ where: { userId: id } }),
    prisma.stageLog.deleteMany({ where: { userId: id } }),
    prisma.user.updateMany({ where: { assigneeId: id }, data: { assigneeId: null } }),
    prisma.lead.updateMany({ where: { assigneeId: id }, data: { assigneeId: null } }),
    prisma.task.updateMany({ where: { assigneeId: id }, data: { assigneeId: null } }),
    prisma.clubGroup.updateMany({ where: { curatorId: id }, data: { curatorId: null } }),
    prisma.user.delete({ where: { id } }),
  ]);
  return NextResponse.json({ ok: true });
}
