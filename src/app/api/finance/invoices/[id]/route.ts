import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { financeSession, financeResponseError, readFinanceBody } from "@/lib/finance/api";
import { FinanceError } from "@/lib/finance/domain";
import { audit, financeWrite } from "@/lib/finance/db";
import { linkInvoiceUser } from "@/lib/finance/service";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await financeSession(); const { id } = await params;
    const invoice = await prisma.invoice.findUnique({ where: { id }, include: { allocations: { include: { transaction: true } }, user: { select: { id: true, firstName: true, lastName: true } } } });
    if (!invoice) throw new FinanceError("Счет не найден", 404);
    const history = await prisma.financeAudit.findMany({ where: { entityId: id }, orderBy: { createdAt: "desc" }, take: 50 });
    return NextResponse.json({ invoice, history });
  } catch (e) { return financeResponseError(e); }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await financeSession(true), { id } = await params;
    const parsed = z.union([
      z.object({ userId: z.string().min(1) }).strict(),
      z.object({ archived: z.boolean() }).strict(),
    ]).safeParse(await readFinanceBody(request));
    if (!parsed.success) throw new FinanceError("Укажите резидента или состояние архива");
    const body = parsed.data;
    if ("userId" in body) return NextResponse.json(await linkInvoiceUser(id, body.userId, session.email));
    const invoice = await financeWrite(async tx => {
      const current = await tx.invoice.findUnique({ where: { id } });
      if (!current) throw new FinanceError("Счет не найден", 404);
      if (current.oneCId) throw new FinanceError("Состояние архива связанного счета изменяется в 1С и обновляется синхронизацией", 409);
      const updated = await tx.invoice.update({ where: { id }, data: { archived: body.archived, archiveReason: body.archived ? "Архивировано в системе" : null } });
      await audit(tx, id, "archive_changed", session.email, body);
      return updated;
    });
    return NextResponse.json(invoice);
  } catch (e) { return financeResponseError(e); }
}
