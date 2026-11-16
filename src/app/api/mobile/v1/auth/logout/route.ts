import { revokeSession } from "@/lib/mobile/auth";
import { handle, ok, readJson, str } from "@/lib/mobile/http";

export const POST = handle(async (req: Request) => {
  const body = await readJson(req);
  await revokeSession(str(body.refreshToken, 200));
  return ok({ ok: true });
});
