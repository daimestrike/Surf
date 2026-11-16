import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { denyUnlessSuperAdmin, getSession } from "@/lib/auth";
import { parseExpense, type ExpenseInput } from "@/lib/expenses";

/**
 * Расходы клуба. Здесь зарплаты, поэтому и смотреть, и менять может только
 * супер-админ — даже тот, кому открыта аналитика, их не видит.
 */
export async function GET() {
  const denied = await denyUnlessSuperAdmin("Расходы клуба");
  if (denied) return denied;
  return NextResponse.json(await prisma.expense.findMany({ orderBy: [{ category: "asc" }, { startDate: "asc" }] }));
}

export async function POST(req: NextRequest) {
  const denied = await denyUnlessSuperAdmin("Расходы клуба");
  if (denied) return denied;
  const parsed = parseExpense(await req.json().catch(() => ({})));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const session = (await getSession())!;
  const admin = await prisma.admin.findUnique({ where: { id: session.id }, select: { name: true } });
  const data = parsed as ExpenseInput;
  const created = await prisma.expense.create({
    data: { ...data, endDate: data.endDate ?? null, person: data.person ?? "", note: data.note ?? "", createdBy: admin?.name ?? session.email },
  });
  return NextResponse.json(created, { status: 201 });
}
