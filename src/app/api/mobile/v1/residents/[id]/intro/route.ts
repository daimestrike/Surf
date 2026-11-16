import { requireResident } from "@/lib/mobile/auth";
import { requestIntro } from "@/lib/mobile/club-life";
import { handle, ok, readJson, str } from "@/lib/mobile/http";

/** «Познакомьте нас» — запрос менеджеру */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireResident(req);
  const { id } = await ctx.params;
  const body = await readJson(req);
  return ok(await requestIntro(user, id, str(body.note, 500)));
});
