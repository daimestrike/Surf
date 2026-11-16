import { requireResident } from "@/lib/mobile/auth";
import { registerEvent } from "@/lib/mobile/club";
import { handle, ok } from "@/lib/mobile/http";

/** Запись — те же правила, что у кнопки «Записаться» в боте (registerForEvent) */
export const POST = handle(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const user = await requireResident(req);
  const { id } = await params;
  return ok(await registerEvent(user, id));
});
