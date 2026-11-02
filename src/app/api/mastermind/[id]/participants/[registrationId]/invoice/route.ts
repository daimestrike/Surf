import { denyUnlessSection } from "@/lib/auth";
import { issueMastermindInvoice } from "@/lib/mastermind";
import { mastermindError, mastermindSession } from "@/lib/mastermind-api";
import { readFinanceBody } from "@/lib/finance/api";

export async function POST(request: Request, { params }: { params: Promise<{ id: string; registrationId: string }> }) {
  const sectionDenied = await denyUnlessSection("mastermind");
  if (sectionDenied) return sectionDenied;
  try {
    const session = await mastermindSession(true); const { id, registrationId } = await params;
    return Response.json(await issueMastermindInvoice(id, registrationId, await readFinanceBody(request), session.email), { status: 201 });
  } catch (error) { return mastermindError(error); }
}
