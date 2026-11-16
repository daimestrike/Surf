import { optionalResident } from "@/lib/mobile/auth";
import { listEvents } from "@/lib/mobile/club";
import { handle, ok } from "@/lib/mobile/http";

export const GET = handle(async (req: Request) => {
  const user = await optionalResident(req);
  const url = new URL(req.url);
  return ok(await listEvents(user, url.searchParams.get("filter") ?? "all", url.searchParams.get("category") ?? ""));
});
