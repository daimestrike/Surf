import { requireResident } from "@/lib/mobile/auth";
import { dialogFile } from "@/lib/mobile/club";
import { ApiError, handle, ok } from "@/lib/mobile/http";

/** Файл менеджеру: multipart, поля file и caption */
export const POST = handle(async (req: Request) => {
  const user = await requireResident(req);
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) throw new ApiError(400, "no_file", "Прикрепите фото или PDF.");
  const caption = String(form?.get("caption") ?? "").trim().slice(0, 1000);
  return ok(await dialogFile(user, file, caption));
});
