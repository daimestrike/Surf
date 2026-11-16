import { optionalResident } from "@/lib/mobile/auth";
import { eventCard } from "@/lib/mobile/club";
import { handle, ok } from "@/lib/mobile/http";

export const GET = handle(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const user = await optionalResident(req);
  const { id } = await params;
  return ok(await eventCard(user, id));
});
