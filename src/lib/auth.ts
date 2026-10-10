import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { prisma } from "./prisma";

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
  return await verifyToken(token);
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
  if (!session) return false;
  if (session.role === "super_admin") return true;
  const admin = await prisma.admin.findUnique({ where: { id: session.id }, select: { canSeeAnalytics: true } });
  return admin?.canSeeAnalytics === true;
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
