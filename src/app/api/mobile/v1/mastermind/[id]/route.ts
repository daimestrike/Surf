import { requireResident } from "@/lib/mobile/auth";
import { meetingRequest } from "@/lib/mobile/club-life";
import { handle, ok, readJson, str } from "@/lib/mobile/http";

/** «Не смогу прийти» / «Хочу участвовать» по встрече мастермайнда */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireResident(req);
  const { id } = await ctx.params;
  const body = await readJson(req);
  return ok(await meetingRequest(user, id, str(body.kind, 10)));
});
