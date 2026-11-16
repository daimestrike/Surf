import { denyUnlessSection } from "@/lib/auth";
import { recordMastermindPayment } from "@/lib/mastermind";
import { mastermindError, mastermindSession } from "@/lib/mastermind-api";
import { readFinanceBody } from "@/lib/finance/api";

export async function POST(request: Request, { params }: { params: Promise<{ invoiceId: string }> }) {
  const sectionDenied = await denyUnlessSection("mastermind");
  if (sectionDenied) return sectionDenied;
  try {
    const session = await mastermindSession(true); const { invoiceId } = await params;
    return Response.json(await recordMastermindPayment(invoiceId, await readFinanceBody(request), session.email), { status: 201 });
  } catch (error) { return mastermindError(error); }
}
