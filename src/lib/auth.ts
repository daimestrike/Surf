import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { prisma } from "./prisma";
import { sectionsFor, type SectionKey } from "./section-access";
import { seenIsStale } from "./admin-review";

const secret = new TextEncoder().encode(
  process.env.JWT_SECRET || "fallback-secret"
);

export async function signToken(payload: {
  id: string;
  email: string;
  role: string;
}) {
  return await new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime("7d")
    .sign(secret);
}

export async function verifyToken(token: string) {
  try {
    const { payload } = await jwtVerify(token, secret);
    return payload as { id: string; email: string; role: string };
  } catch {
    return null;
  }
}

export async function getSession() {
  const cookieStore = await cookies();
  const token = cookieStore.get("admin_token")?.value;
  if (!token) return null;
  const payload = await verifyToken(token);
  if (!payload) return null;
  // Права и роль читаются заново: отзыв доступа действует с тем же токеном.
  const found = await prisma.admin.findUnique({ where: { id: payload.id }, select: { id: true, email: true, role: true, canSeeAnalytics: true, sectionAccess: true, lastSeenAt: true } });
  if (!found) return null;
  const { lastSeenAt, ...admin } = found;
  // «Был в панели» на странице администраторов. Не ждём записи и не падаем
  // из-за неё: это отметка для людей, а не часть проверки доступа
  if (seenIsStale(lastSeenAt)) prisma.admin.update({ where: { id: admin.id }, data: { lastSeenAt: new Date() } }).catch(() => {});
  return { ...admin, sections: sectionsFor(admin) };
}

/**
 * Проверка для действий, которые в интерфейсе заявлены как доступные
 * только супер-админу (удаление сущностей, настройки бота, администраторы).
 * Возвращает готовый ответ с отказом или null, если доступ есть.
 */
export async function denyUnlessSuperAdmin(action = "Это действие"): Promise<NextResponse | null> {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (session.role !== "super_admin") {
    return NextResponse.json(
      { error: `${action} доступно только супер-администратору` },
      { status: 403 }
    );
  }
  return null;
}

/**
 * Видит ли сотрудник раздел «Аналитика».
 *
 * Там выручка, дебиторка и отток — это не для каждого ассистента. Супер-админ
 * видит всегда, остальным доступ выдаёт он на странице «Администраторы».
 * Флаг читаем из базы, а не из токена: иначе выданный или отозванный доступ
 * заработал бы только после повторного входа, а токен живёт неделю.
 */
export async function canSeeAnalytics(session: { id: string; role: string } | null): Promise<boolean> {
  return hasSectionAccess(session, "analytics");
}

/** Отказ для API аналитики или null, если доступ есть */
export async function denyUnlessAnalytics(): Promise<NextResponse | null> {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await canSeeAnalytics(session))) {
    return NextResponse.json(
      { error: "Аналитика доступна супер-администратору и тем, кому он её открыл" },
      { status: 403 }
    );
  }
  return null;
}

export async function requireAuth(requiredRole?: string) {
  const session = await getSession();
  if (!session) return null;
  if (requiredRole && session.role !== requiredRole && session.role !== "super_admin") return null;
  return session;
}

export async function getAdmin(id: string) {
  return prisma.admin.findUnique({ where: { id } });
}

/** Актуальные права аккаунта; сессии, переданные внутренним сервисом, тоже проверяются по базе. */
export async function hasSectionAccess(session: { id: string; role: string } | null, section: SectionKey): Promise<boolean> {
  if (!session) return false;
  const admin = await prisma.admin.findUnique({ where: { id: session.id }, select: { role: true, sectionAccess: true, canSeeAnalytics: true } });
  return !!admin && sectionsFor(admin).includes(section);
}

/** Доступ, если открыт хотя бы один из разделов — для общего, вроде загрузки картинок */
export async function denyUnlessAnySection(...sections: SectionKey[]): Promise<NextResponse | null> {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!sections.some(s => session.sections.includes(s))) return NextResponse.json({ error: "Доступ к разделу закрыт супер-администратором" }, { status: 403 });
  return null;
}

export async function denyUnlessSection(section: SectionKey): Promise<NextResponse | null> {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!session.sections.includes(section)) return NextResponse.json({ error: "Доступ к разделу закрыт супер-администратором" }, { status: 403 });
  return null;
}
