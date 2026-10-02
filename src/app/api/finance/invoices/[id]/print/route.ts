import { prisma } from "@/lib/prisma";
import { financeSession, financeResponseError } from "@/lib/finance/api";
import { FinanceError } from "@/lib/finance/domain";
import { printInvoice } from "@/lib/finance/print";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await financeSession(); const { id } = await params;
    const invoice = await prisma.invoice.findUnique({ where: { id } });
    if (!invoice) throw new FinanceError("Счет не найден", 404);
    return new Response(printInvoice(invoice), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (e) { return financeResponseError(e); }
}
