import { readFile, stat } from "fs/promises";
import { optionalResident } from "@/lib/mobile/auth";
import { ownsDialogFile } from "@/lib/mobile/club";
import { ApiError, handle } from "@/lib/mobile/http";
import { uploadPath } from "@/lib/uploads";
import { contentTypeByName } from "@/lib/tg-download";

/**
 * Файлы для приложения. payments — обложки мероприятий, QR оплаты и обложки
 * альбомов, avatars — фото визиток: их видят и гости, имена файлов случайные. dialogs — вложения
 * переписки, только владельцу.
 */
export const GET = handle(async (req: Request, { params }: { params: Promise<{ kind: string; name: string }> }) => {
  const user = await optionalResident(req);
  const { kind, name } = await params;
  if (kind !== "payments" && kind !== "dialogs" && kind !== "avatars") throw new ApiError(404, "not_found", "Файл не найден.");
  if (kind === "dialogs") {
    if (!user) throw new ApiError(401, "unauthorized", "Нужно войти в приложение.");
    if (!(await ownsDialogFile(user, name))) throw new ApiError(404, "not_found", "Файл не найден.");
  }

  const full = uploadPath(name, kind);
  if (!full) throw new ApiError(400, "bad_name", "Некорректное имя файла.");
  try { await stat(full); } catch { throw new ApiError(404, "not_found", "Файл не найден."); }

  const data = await readFile(full);
  return new Response(new Uint8Array(data), {
    headers: { "Content-Type": contentTypeByName(name), "Cache-Control": kind === "dialogs" ? "private, max-age=86400" : "public, max-age=86400" },
  });
});
