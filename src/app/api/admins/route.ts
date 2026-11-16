import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { adminSelect, resolveStaffUserId } from "@/lib/admin-input";
import { getSession } from "@/lib/auth";
import bcrypt from "bcryptjs";
import { parseSectionAccess } from "@/lib/section-access";
import { normalizeEmail, normalizeRole, MIN_PASSWORD, EMAIL_RE } from "@/lib/admin-input";

export async function GET() {
  const session = await getSession();
  if (!session || session.role !== "super_admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const admins = await prisma.admin.findMany({
    select: adminSelect,
    orderBy: { createdAt: "asc" },
  });

  // isMe — чтобы страница не предлагала удалить или понизить самого себя
  return NextResponse.json(admins.map(a => ({ ...a, isMe: a.id === session.id })));
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== "super_admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json();
  // Приводим к нижнему регистру: иначе учётку, заведённую с заглавной буквы,
  // невозможно найти при входе — поиск по email регистрозависимый
  const email = normalizeEmail(body.email);
  const password = String(body.password ?? "");
  const role = normalizeRole(body.role) ?? "assistant";

  if (!email) return NextResponse.json({ error: "Укажите email" }, { status: 400 });
  if (!EMAIL_RE.test(email)) return NextResponse.json({ error: "Email выглядит неправильно" }, { status: 400 });
  if (password.length < MIN_PASSWORD) {
    return NextResponse.json({ error: `Пароль должен быть не короче ${MIN_PASSWORD} символов` }, { status: 400 });
  }
  if (body.role && !normalizeRole(body.role)) {
    return NextResponse.json({ error: "Неизвестная роль" }, { status: 400 });
  }

  const existing = await prisma.admin.findUnique({ where: { email } });
  if (existing) {
    return NextResponse.json({ error: "Email уже используется" }, { status: 409 });
  }

  const sections = body.sections === undefined ? undefined : parseSectionAccess(body.sections);
  if (sections === null) return NextResponse.json({ error: "Неизвестные разделы доступа" }, { status: 400 });
  const hash = await bcrypt.hash(password, 12);

  const staffUserId = await resolveStaffUserId(body.staffUserId);
  if (staffUserId === false) return NextResponse.json({ error: "Этот сотрудник уже привязан к другому аккаунту" }, { status: 409 });

  const admin = await prisma.admin.create({
    data: {
      email, name: String(body.name ?? "").trim() || email, password: hash, role, staffUserId,
      canSeeAnalytics: sections ? sections.includes("analytics") : body.canSeeAnalytics === true,
      sectionAccess: sections ? JSON.stringify(sections) : null,
    },
    select: adminSelect,
  });

  return NextResponse.json(admin, { status: 201 });
}
