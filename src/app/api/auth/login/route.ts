import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { signToken } from "@/lib/auth";
import { normalizeEmail } from "@/lib/admin-input";

export async function POST(req: NextRequest) {
  const body = await req.json();
  const password = String(body.password ?? "");
  // Тот же нижний регистр, что и при создании — иначе вход зависит от того,
  // как именно набран адрес
  const email = normalizeEmail(body.email);

  const admin = await prisma.admin.findUnique({ where: { email } });
  if (!admin) {
    return NextResponse.json({ error: "Неверный email или пароль" }, { status: 401 });
  }

  const valid = await bcrypt.compare(password, admin.password);
  if (!valid) {
    return NextResponse.json({ error: "Неверный email или пароль" }, { status: 401 });
  }

  await prisma.admin.update({ where: { id: admin.id }, data: { lastSeenAt: new Date() } });
  const token = await signToken({ id: admin.id, email: admin.email, role: admin.role });

  const response = NextResponse.json({ ok: true, role: admin.role });
  response.cookies.set("admin_token", token, {
    httpOnly: true,
    secure: process.env.SECURE_COOKIE === "true",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 7,
    path: "/",
  });

  return response;
}
