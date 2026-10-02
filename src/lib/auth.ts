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

export async function requireAuth(requiredRole?: string) {
  const session = await getSession();
  if (!session) return null;
  if (requiredRole && session.role !== requiredRole && session.role !== "super_admin") return null;
  return session;
}

export async function getAdmin(id: string) {
  return prisma.admin.findUnique({ where: { id } });
}
