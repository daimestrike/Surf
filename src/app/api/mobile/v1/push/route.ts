import { requireResidentSession } from "@/lib/mobile/auth";
import { pushProvider, savePushToken } from "@/lib/mobile/notify";
import { handle, ok, readJson, str } from "@/lib/mobile/http";

/** Push-токен этого телефона: provider fcm (Firebase), rustore, apns или apns_sandbox (сборка из Xcode). Пустой токен — снять */
export const POST = handle(async (req: Request) => {
  const { sessionId } = await requireResidentSession(req);
  const body = await readJson(req);
  return ok(await savePushToken(sessionId, str(body.token, 4096), pushProvider(body.provider)));
});
