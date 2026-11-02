import { denyUnlessSection } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { mastermindError, mastermindSession } from "@/lib/mastermind-api";
import { FinanceError } from "@/lib/finance/domain";
import { printInvoice } from "@/lib/finance/print";

export async function GET(_request: Request, { params }: { params: Promise<{ invoiceId: string }> }) {
  const sectionDenied = await denyUnlessSection("mastermind");
  if (sectionDenied) return sectionDenied;
  try {
    await mastermindSession(); const { invoiceId } = await params;
    const invoice = await prisma.mastermindInvoice.findUnique({ where: { id: invoiceId }, include: { registration: { include: { meeting: { include: { group: true } } } } } });
    if (!invoice) throw new FinanceError("Счет не найден", 404);
    return new Response(printInvoice({ ...invoice, archived: invoice.registration.cancelled }, true), {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (error) { return mastermindError(error); }
}
