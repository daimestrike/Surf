import { denyUnlessSection } from "@/lib/auth";
import { addMastermindParticipant } from "@/lib/mastermind";
import { mastermindError, mastermindSession } from "@/lib/mastermind-api";
import { readFinanceBody } from "@/lib/finance/api";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("mastermind");
  if (sectionDenied) return sectionDenied;
  try {
    await mastermindSession(); const { id } = await params;
    return Response.json(await addMastermindParticipant(id, await readFinanceBody(request)), { status: 201 });
  } catch (error) { return mastermindError(error); }
}
