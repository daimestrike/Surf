import { denyUnlessSection } from "@/lib/auth";
import { updateMastermindParticipant } from "@/lib/mastermind";
import { mastermindError, mastermindSession } from "@/lib/mastermind-api";
import { readFinanceBody } from "@/lib/finance/api";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string; registrationId: string }> }) {
  const sectionDenied = await denyUnlessSection("mastermind");
  if (sectionDenied) return sectionDenied;
  try {
    await mastermindSession(); const { id, registrationId } = await params;
    return Response.json(await updateMastermindParticipant(id, registrationId, await readFinanceBody(request)));
  } catch (error) { return mastermindError(error); }
}
