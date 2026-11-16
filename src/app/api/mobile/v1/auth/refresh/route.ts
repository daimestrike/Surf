import { refreshTokens } from "@/lib/mobile/auth";
import { handle, ok, readJson, str } from "@/lib/mobile/http";

export const POST = handle(async (req: Request) => {
  const body = await readJson(req);
  return ok(await refreshTokens(str(body.refreshToken, 200)));
});
