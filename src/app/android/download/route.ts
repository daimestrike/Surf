import { readFile } from "fs/promises";
import { currentRelease } from "@/lib/android-app";

/**
 * APK приложения клуба. Открыт без входа: его скачивают резиденты
 * с телефона, а без аккаунта в клубе приложение всё равно не пустит —
 * вход по коду в Telegram
 */
export async function GET() {
  const r = currentRelease();
  if (!r) return new Response("Приложение ещё не выложено", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const data = await readFile(r.filePath);
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "application/vnd.android.package-archive",
      "Content-Length": String(data.length),
      "Content-Disposition": `attachment; filename="${r.file}"`,
      // Ссылка одна на все версии — кэшировать нельзя, иначе скачают старую
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
