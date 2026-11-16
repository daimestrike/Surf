import { requireResident } from "@/lib/mobile/auth";
import { removeContact } from "@/lib/mobile/card";
import { handle, ok } from "@/lib/mobile/http";

/** Убрать из своих знакомств. У второго человека запись остаётся */
export const DELETE = handle(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const user = await requireResident(req);
  const { id } = await params;
  return ok(await removeContact(user, id));
});
