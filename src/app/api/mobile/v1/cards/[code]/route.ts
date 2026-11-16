import { optionalResident } from "@/lib/mobile/auth";
import { cardByCode } from "@/lib/mobile/card";
import { handle, ok } from "@/lib/mobile/http";

/** Визитка по коду из QR. Гость видит её без контактов — их открывает знакомство */
export const GET = handle(async (req: Request, { params }: { params: Promise<{ code: string }> }) => {
  const viewer = await optionalResident(req);
  const { code } = await params;
  return ok(await cardByCode(viewer, code, req));
});
