import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { RELEASE } from "@/lib/release-notes";

/** Видел ли этот аккаунт окно «Что нового» текущего выпуска */
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const admin = await prisma.admin.findUnique({ where: { id: session.id }, select: { seenRelease: true } });
  // seenRelease — чтобы окно показало только то, что вышло после прошлого просмотра
  return NextResponse.json({ release: RELEASE, seen: admin?.seenRelease === RELEASE, seenRelease: admin?.seenRelease ?? "", superAdmin: session.role === "super_admin" });
}

/** Закрыл окно — больше не показываем, пока не выйдет следующий выпуск */
export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await prisma.admin.update({ where: { id: session.id }, data: { seenRelease: RELEASE } }).catch(() => null);
  return NextResponse.json({ ok: true });
}
