import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { adminSelect, resolveStaffUserId } from "@/lib/admin-input";
import { getSession } from "@/lib/auth";
import { normalizeEmail, normalizeRole, MIN_PASSWORD, EMAIL_RE } from "@/lib/admin-input";
import bcrypt from "bcryptjs";
import { parseSectionAccess, sectionsFor } from "@/lib/section-access";

/** Сколько останется супер-админов, если этот перестанет им быть */
async function otherSuperAdmins(exceptId: string): Promise<number> {
  return prisma.admin.count({ where: { role: "super_admin", id: { not: exceptId } } });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role !== "super_admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  const body = await req.json();

  const target = await prisma.admin.findUnique({ where: { id } });
  if (!target) return NextResponse.json({ error: "Администратор не найден" }, { status: 404 });

  const data: Record<string, string | boolean | null> = {};

  // Доступ к аналитике выдаёт и отзывает только супер-админ — проверка выше
  if (body.sections !== undefined) {
    const sections = parseSectionAccess(body.sections);
    if (!sections) return NextResponse.json({ error: "Неизвестные разделы доступа" }, { status: 400 });
    data.sectionAccess = JSON.stringify(sections);
    data.canSeeAnalytics = sections.includes("analytics");
  } else if (body.canSeeAnalytics !== undefined) {
    const sections: import("@/lib/section-access").SectionKey[] = sectionsFor(target).filter(k => k !== "analytics");
    if (body.canSeeAnalytics === true) sections.push("analytics");
    data.sectionAccess = JSON.stringify(sections);
    data.canSeeAnalytics = body.canSeeAnalytics === true;
  }

  // Привязка к сотруднику: по ней ассистент видит свои задачи
  if (body.staffUserId !== undefined) {
    const staffUserId = await resolveStaffUserId(body.staffUserId, id);
    if (staffUserId === false) return NextResponse.json({ error: "Этот сотрудник уже привязан к другому аккаунту" }, { status: 409 });
    data.staffUserId = staffUserId;
  }

  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (!name) return NextResponse.json({ error: "Укажите имя" }, { status: 400 });
    data.name = name;
  }

  // Email раньше нельзя было исправить вообще — опечатка чинилась только пересозданием
  if (body.email !== undefined) {
    const email = normalizeEmail(body.email);
    if (!EMAIL_RE.test(email)) return NextResponse.json({ error: "Email выглядит неправильно" }, { status: 400 });
    if (email !== target.email) {
      const busy = await prisma.admin.findUnique({ where: { email } });
      if (busy) return NextResponse.json({ error: "Email уже используется" }, { status: 409 });
      data.email = email;
    }
  }

  if (body.password) {
    const password = String(body.password);
    if (password.length < MIN_PASSWORD) {
      return NextResponse.json({ error: `Пароль должен быть не короче ${MIN_PASSWORD} символов` }, { status: 400 });
    }
    data.password = await bcrypt.hash(password, 12);
  }

  if (body.role) {
    const role = normalizeRole(body.role);
    if (!role) return NextResponse.json({ error: "Неизвестная роль" }, { status: 400 });

    // Понизив себя, супер-админ мгновенно терял доступ к этому разделу
    if (id === session.id && role !== "super_admin") {
      return NextResponse.json(
        { error: "Нельзя понизить самого себя — попросите другого супер-администратора" },
        { status: 400 }
      );
    }
    // И нельзя оставить систему совсем без супер-админа
    if (target.role === "super_admin" && role !== "super_admin" && (await otherSuperAdmins(id)) === 0) {
      return NextResponse.json(
        { error: "Это последний супер-администратор — сначала назначьте другого" },
        { status: 400 }
      );
    }
    data.role = role;
  }

  const admin = await prisma.admin.update({
    where: { id },
    data,
    select: adminSelect,
  });

  return NextResponse.json(admin);
}

export async function DELETE(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role !== "super_admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;

  // нельзя удалить себя
  if (id === session.id) {
    return NextResponse.json({ error: "Нельзя удалить себя" }, { status: 400 });
  }

  const target = await prisma.admin.findUnique({ where: { id } });
  if (!target) return NextResponse.json({ error: "Администратор не найден" }, { status: 404 });

  if (target.role === "super_admin" && (await otherSuperAdmins(id)) === 0) {
    return NextResponse.json(
      { error: "Это последний супер-администратор — сначала назначьте другого" },
      { status: 400 }
    );
  }

  await prisma.admin.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
