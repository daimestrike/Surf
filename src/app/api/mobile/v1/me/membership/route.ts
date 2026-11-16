import { requireResident } from "@/lib/mobile/auth";
import { membershipRequest, myMembership } from "@/lib/mobile/club-life";
import { handle, ok, readJson, str } from "@/lib/mobile/http";

/** Членство и счета резидента */
export const GET = handle(async (req: Request) => ok(await myMembership(await requireResident(req))));

/** Продлить членство или попросить счёт — уходит менеджеру */
export const POST = handle(async (req: Request) => {
  const user = await requireResident(req);
  const body = await readJson(req);
  return ok(await membershipRequest(user, str(body.kind, 20), str(body.comment, 500)));
});
