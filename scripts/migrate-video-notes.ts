/** Добавочная миграция: не пересоздаёт существующие таблицы и не удаляет данные. */
import { PrismaClient } from "@prisma/client";
import path from "path";

const db = new PrismaClient();
async function main() {
  const database = process.env.DATABASE_URL;
  if (!database?.startsWith("file:")) throw new Error("Ожидается SQLite DATABASE_URL");
  // SQLite делает согласованную копию, включая данные из WAL.
  const backup = path.join("/tmp", `wbsurf-before-video-${Date.now()}.db`);
  await db.$executeRawUnsafe(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
  await db.$transaction(async tx => {
    for (const table of ["Broadcast", "DialogMessage"]) {
      const cols = await tx.$queryRawUnsafe<{ name: string }[]>(`PRAGMA table_info("${table}")`);
      if (!cols.length) throw new Error(`Таблица ${table} отсутствует: сначала создайте базовую схему`);
      if (!cols.some(c => c.name === "botId")) await tx.$executeRawUnsafe(`ALTER TABLE "${table}" ADD COLUMN "botId" TEXT NOT NULL DEFAULT ''`);
      if (!cols.some(c => c.name === "videoNoteId")) await tx.$executeRawUnsafe(`ALTER TABLE "${table}" ADD COLUMN "videoNoteId" TEXT`);
    }
    await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "VideoNote" (
      "id" TEXT NOT NULL PRIMARY KEY, "botId" TEXT NOT NULL, "name" TEXT NOT NULL,
      "file" TEXT NOT NULL, "duration" INTEGER NOT NULL, "length" INTEGER NOT NULL,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
    await tx.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "VideoNote_botId_idx" ON "VideoNote"("botId")`);
    await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "BotVideoAction" (
      "id" TEXT NOT NULL PRIMARY KEY, "botId" TEXT NOT NULL, "action" TEXT NOT NULL,
      "videoNoteId" TEXT NOT NULL, "lastError" TEXT NOT NULL DEFAULT '')`);
    await tx.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "BotVideoAction_botId_action_key" ON "BotVideoAction"("botId", "action")`);
  });
  console.log(`Схема видеокружков готова. Резервная копия: ${backup}`);
}
main().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => db.$disconnect());
