import { requireResident } from "@/lib/mobile/auth";
import { setAvatar } from "@/lib/mobile/card";
import { ApiError, handle, ok } from "@/lib/mobile/http";

/** Фото для визитки: multipart, поле file */
export const POST = handle(async (req: Request) => {
  const user = await requireResident(req);
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) throw new ApiError(400, "no_file", "Выберите фото.");
  return ok(await setAvatar(user, file, req));
});

export const DELETE = handle(async (req: Request) => ok(await setAvatar(await requireResident(req), null, req)));
