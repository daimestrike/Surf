import { denyUnlessSection } from "@/lib/auth";
import { deleteMastermindGuest, updateMastermindGuest } from "@/lib/mastermind";
import { mastermindError, mastermindSession } from "@/lib/mastermind-api";
import { readFinanceBody } from "@/lib/finance/api";

type Params = { params: Promise<{ id: string; guestId: string }> };

/** Отметка «пришёл / не пришёл» и заметка о госте */
export async function PATCH(request: Request, { params }: Params) {
  const sectionDenied = await denyUnlessSection("mastermind");
  if (sectionDenied) return sectionDenied;
  try {
    await mastermindSession(); const { id, guestId } = await params;
    return Response.json(await updateMastermindGuest(id, guestId, await readFinanceBody(request)));
  } catch (error) { return mastermindError(error); }
}

export async function DELETE(_request: Request, { params }: Params) {
  const sectionDenied = await denyUnlessSection("mastermind");
  if (sectionDenied) return sectionDenied;
  try {
    await mastermindSession(); const { id, guestId } = await params;
    return Response.json(await deleteMastermindGuest(id, guestId));
  } catch (error) { return mastermindError(error); }
}
