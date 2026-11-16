import { requireResident } from "@/lib/mobile/auth";
import { findResidents } from "@/lib/mobile/club-life";
import { handle, ok, readJson, str } from "@/lib/mobile/http";

/** Поиск резидентов по свободному запросу — ИИ по открытым анкетам */
export const POST = handle(async (req: Request) => {
  const user = await requireResident(req);
  const body = await readJson(req);
  return ok(await findResidents(user, str(body.query, 300), req));
});
