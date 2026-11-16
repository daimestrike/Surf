import { requireResident } from "@/lib/mobile/auth";
import { myCard, updateMyCard } from "@/lib/mobile/card";
import { handle, ok, readJson } from "@/lib/mobile/http";

/** Своя визитка: что рассказал о себе, статус в клубе, код для QR */
export const GET = handle(async (req: Request) => ok(await myCard(await requireResident(req), req)));

/** Правка визитки. Поля, которых нет в запросе, не трогаем */
export const PATCH = handle(async (req: Request) => {
  const user = await requireResident(req);
  return ok(await updateMyCard(user, await readJson(req), req));
});
