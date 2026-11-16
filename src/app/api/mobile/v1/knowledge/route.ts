import { requireResident } from "@/lib/mobile/auth";
import { knowledge } from "@/lib/mobile/club";
import { handle, ok } from "@/lib/mobile/http";

/** Без categoryId — корневые разделы, с ним — подразделы и статьи */
export const GET = handle(async (req: Request) => {
  await requireResident(req);
  return ok(await knowledge(new URL(req.url).searchParams.get("categoryId") ?? ""));
});
