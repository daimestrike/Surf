import { requestOtp } from "@/lib/mobile/auth";
import { handle, ok, readJson, str } from "@/lib/mobile/http";

/** Шаг 1 входа: прислать код на номер из карточки резидента */
export const POST = handle(async (req: Request) => {
  const body = await readJson(req);
  return ok(await requestOtp(str(body.phone, 40)));
});
