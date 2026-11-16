import { requireResident } from "@/lib/mobile/auth";
import { submitProof } from "@/lib/mobile/club";
import { ApiError, handle, ok } from "@/lib/mobile/http";

/** Чек оплаты: multipart, поле file — фото или PDF */
export const POST = handle(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const user = await requireResident(req);
  const { id } = await params;
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) throw new ApiError(400, "no_file", "Прикрепите фото или PDF чека.");
  return ok(await submitProof(user, id, file));
});
