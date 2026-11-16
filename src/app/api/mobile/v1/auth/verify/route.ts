import { verifyOtp } from "@/lib/mobile/auth";
import { handle, ok, readJson, str } from "@/lib/mobile/http";

/** Шаг 2 входа: код из сообщения → пара токенов */
export const POST = handle(async (req: Request) => {
  const body = await readJson(req);
  return ok(await verifyOtp(str(body.phone, 40), str(body.code, 10), {
    deviceName: str(body.deviceName, 120),
    appVersion: str(body.appVersion, 40),
  }));
});
