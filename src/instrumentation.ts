/**
 * Выполняется один раз при старте сервера Next, до первого запроса.
 * Досоздаём новые колонки в базе: deploy.sh миграций не запускает
 * (см. lib/schema-guard).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { ensureSchema } = await import("./lib/schema-guard");
  await ensureSchema();
}
