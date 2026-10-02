import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { financeSession, financeResponseError, readFinanceBody } from "@/lib/finance/api";
import { allocateTransaction, removeAllocation } from "@/lib/finance/service";
import { FinanceError, minorSchema } from "@/lib/finance/domain";
import { audit, financeWrite } from "@/lib/finance/db";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await financeSession(); const { id } = await params;
    const transaction = await prisma.bankTransaction.findUnique({ where: { id }, include: {
      allocations: { include: { invoice: { select: { id: true, number: true, oneCNumber: true, userId: true } } } },
    } });
    if (!transaction) throw new FinanceError("Поступление не найдено", 404);
    return NextResponse.json({ transaction }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) { return financeResponseError(e); }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await financeSession(true), { id } = await params;
    const body = z.union([
      z.object({ invoiceId: z.string().min(1), amountMinor: minorSchema.positive() }).strict(),
      z.object({ ignored: z.boolean() }).strict(),
    ]).safeParse(await readFinanceBody(request));
    if (!body.success) throw new FinanceError("Проверьте счет и сумму распределения");
    if ("invoiceId" in body.data) return NextResponse.json(await allocateTransaction(id, body.data.invoiceId, body.data.amountMinor, session.email));
    const ignored = body.data.ignored;
    const transaction = await financeWrite(async tx => {
      const row = await tx.bankTransaction.findUnique({ where: { id }, include: { allocations: true } });
      if (!row) throw new FinanceError("Поступление не найдено", 404);
      if (row.allocations.length) throw new FinanceError("Сначала снимите привязки к счетам", 409);
      const updated = await tx.bankTransaction.update({ where: { id }, data: { ignored } });
      await audit(tx, id, "transaction_ignored", session.email, { ignored });
      return updated;
    });
    return NextResponse.json(transaction);
  } catch (e) { return financeResponseError(e); }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await financeSession(true), { id } = await params;
    const body = z.object({ invoiceId: z.string().min(1) }).strict().safeParse(await readFinanceBody(request));
    if (!body.success) throw new FinanceError("Укажите счет для снятия привязки");
    return NextResponse.json(await removeAllocation(id, body.data.invoiceId, session.email));
  } catch (e) { return financeResponseError(e); }
}
