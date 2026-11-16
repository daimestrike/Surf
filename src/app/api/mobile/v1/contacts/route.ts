import { requireResident } from "@/lib/mobile/auth";
import { addContact, listContacts } from "@/lib/mobile/card";
import { handle, ok, readJson, str } from "@/lib/mobile/http";

/** Знакомства: обменялись визитками или встретились на Квантум Кофе */
export const GET = handle(async (req: Request) => ok({ contacts: await listContacts(await requireResident(req), req) }));

/** Добавить по коду визитки — отсканировал QR или открыл ссылку */
export const POST = handle(async (req: Request) => {
  const user = await requireResident(req);
  const body = await readJson(req);
  return ok(await addContact(user, str(body.code, 40), req));
});
