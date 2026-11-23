import { requireResident } from "@/lib/mobile/auth";
import { notificationsSince } from "@/lib/mobile/notify";
import { handle, ok } from "@/lib/mobile/http";

/** Новые уведомления после ?after=ISO. Без after — отметка, с какого места считать */
export const GET = handle(async (req: Request) => {
  const user = await requireResident(req);
  return ok(await notificationsSince(user.id, new URL(req.url).searchParams.get("after") ?? ""));
});
