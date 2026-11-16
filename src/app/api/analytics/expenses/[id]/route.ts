import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { denyUnlessSuperAdmin } from "@/lib/auth";
import { parseExpense } from "@/lib/expenses";

type Ctx = { params: Promise<{ id: string }> };

/** Правка расхода. Чтобы прекратить повторяющийся — дата окончания, а не удаление: история останется */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const denied = await denyUnlessSuperAdmin("Расходы клуба");
  if (denied) return denied;
  const { id } = await params;
  const old = await prisma.expense.findUnique({ where: { id } });
  if (!old) return NextResponse.json({ error: "Расход не найден" }, { status: 404 });
  const parsed = parseExpense(await req.json().catch(() => ({})), true);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const start = parsed.startDate ?? old.startDate;
  const end = parsed.endDate !== undefined ? parsed.endDate : old.endDate;
  if (end && end < start) return NextResponse.json({ error: "Окончание раньше начала" }, { status: 400 });
  return NextResponse.json(await prisma.expense.update({ where: { id }, data: parsed }));
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const denied = await denyUnlessSuperAdmin("Расходы клуба");
  if (denied) return denied;
  const { id } = await params;
  const r = await prisma.expense.deleteMany({ where: { id } });
  if (!r.count) return NextResponse.json({ error: "Расход не найден" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
