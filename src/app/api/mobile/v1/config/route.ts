import { optionalResident } from "@/lib/mobile/auth";
import { appConfig } from "@/lib/mobile/club";
import { handle, ok } from "@/lib/mobile/http";

/** Разделы главного экрана и служебные настройки — из панели, как меню бота. Открыто гостям */
export const GET = handle(async (req: Request) => {
  await optionalResident(req);
  return ok(await appConfig());
});
