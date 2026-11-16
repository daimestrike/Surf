import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { denyUnlessSuperAdmin } from "@/lib/auth";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await denyUnlessSuperAdmin("Разбор финансов");
  if (denied) return denied;
  const { id } = await params;
  const row = await prisma.financeAdvice.findUnique({ where: { id } });
  if (!row) return NextResponse.json({ error: "Разбор не найден" }, { status: 404 });
  return NextResponse.json(row);
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await denyUnlessSuperAdmin("Разбор финансов");
  if (denied) return denied;
  const { id } = await params;
  await prisma.financeAdvice.deleteMany({ where: { id } });
  return NextResponse.json({ ok: true });
}
