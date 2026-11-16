import { requireResident } from "@/lib/mobile/auth";
import { profile, updateSettings } from "@/lib/mobile/club";
import { handle, ok, readJson } from "@/lib/mobile/http";

export const GET = handle(async (req: Request) => ok(await profile(await requireResident(req))));

/** Настройки резидента: пока только напоминания о мероприятиях — общие с ботом */
export const PATCH = handle(async (req: Request) => {
  const user = await requireResident(req);
  await updateSettings(user, await readJson(req));
  return ok(await profile(await requireResident(req)));
});
