import { joinRequest } from "@/lib/mobile/join";
import { handle, ok, readJson, str } from "@/lib/mobile/http";

/** «Хочу в клуб» — заявка гостя: открыто без входа */
export const POST = handle(async (req: Request) => {
  const body = await readJson(req);
  return ok(await joinRequest({ name: str(body.name, 120), phone: str(body.phone, 40), comment: str(body.comment, 1200) }));
});
