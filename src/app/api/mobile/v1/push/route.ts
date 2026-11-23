import { requireResidentSession } from "@/lib/mobile/auth";
import { savePushToken } from "@/lib/mobile/notify";
import { handle, ok, readJson, str } from "@/lib/mobile/http";

/** Push-токен этого телефона: provider fcm (Firebase) или rustore. Пустой токен — снять */
export const POST = handle(async (req: Request) => {
  const { sessionId } = await requireResidentSession(req);
  const body = await readJson(req);
  return ok(await savePushToken(sessionId, str(body.token, 4096), body.provider === "rustore" ? "rustore" : "fcm"));
});
