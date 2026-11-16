import { requireResident } from "@/lib/mobile/auth";
import { article } from "@/lib/mobile/club";
import { handle, ok } from "@/lib/mobile/http";

export const GET = handle(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  await requireResident(req);
  const { id } = await params;
  return ok(await article(id));
});
