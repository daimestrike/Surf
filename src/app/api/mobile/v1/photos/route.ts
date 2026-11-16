import { optionalResident } from "@/lib/mobile/auth";
import { photos } from "@/lib/mobile/club";
import { handle, ok } from "@/lib/mobile/http";

export const GET = handle(async (req: Request) => {
  await optionalResident(req);
  return ok({ albums: await photos() });
});
