import { requireResident } from "@/lib/mobile/auth";
import { dialogHistory, dialogSend } from "@/lib/mobile/club";
import { handle, ok, readJson, str } from "@/lib/mobile/http";

/** История чата; ?after=ISO — только новые сообщения (для опроса во время открытого чата) */
export const GET = handle(async (req: Request) => {
  const user = await requireResident(req);
  return ok(await dialogHistory(user, new URL(req.url).searchParams.get("after") ?? ""));
});

export const POST = handle(async (req: Request) => {
  const user = await requireResident(req);
  const body = await readJson(req);
  return ok(await dialogSend(user, str(body.text, 4000)));
});
