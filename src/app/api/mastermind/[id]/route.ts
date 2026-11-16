import { denyUnlessSection } from "@/lib/auth";
import { updateMastermind } from "@/lib/mastermind";
import { mastermindError, mastermindSession } from "@/lib/mastermind-api";
import { readFinanceBody } from "@/lib/finance/api";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("mastermind");
  if (sectionDenied) return sectionDenied;
  try {
    await mastermindSession(); const { id } = await params;
    return Response.json(await updateMastermind(id, await readFinanceBody(request)));
  } catch (error) { return mastermindError(error); }
}
