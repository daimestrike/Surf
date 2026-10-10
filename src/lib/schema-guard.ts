import { prisma } from "./prisma";

/**
 * Добавочные колонки, которые панель и бот досоздают в базе сами при старте.
 *
 * deploy.sh миграций не запускает, а Prisma читает каждую колонку из схемы:
 * выкатили код с новым полем, а колонки в базе нет — и падает всё, что
 * читает резидентов, включая бота. Поэтому новые поля добавляются здесь,
 * идемпотентно: есть колонка — ничего не делаем.
 *
 * Только добавление с значением по умолчанию: существующие данные не меняются.
 */
const COLUMNS: Array<{ table: string; column: string; ddl: string }> = [
  { table: "User", column: "isModerator", ddl: `ALTER TABLE "User" ADD COLUMN "isModerator" BOOLEAN NOT NULL DEFAULT false` },
  { table: "MastermindMeeting", column: "endDate", ddl: `ALTER TABLE "MastermindMeeting" ADD COLUMN "endDate" DATETIME` },
  { table: "Admin", column: "seenRelease", ddl: `ALTER TABLE "Admin" ADD COLUMN "seenRelease" TEXT NOT NULL DEFAULT ''` },
  { table: "Admin", column: "canSeeAnalytics", ddl: `ALTER TABLE "Admin" ADD COLUMN "canSeeAnalytics" BOOLEAN NOT NULL DEFAULT false` },
  // Доска задач: задача знает доску, колонку и место в ней
  { table: "Task", column: "boardId", ddl: `ALTER TABLE "Task" ADD COLUMN "boardId" TEXT` },
  { table: "Task", column: "columnId", ddl: `ALTER TABLE "Task" ADD COLUMN "columnId" TEXT` },
  { table: "Task", column: "position", ddl: `ALTER TABLE "Task" ADD COLUMN "position" REAL NOT NULL DEFAULT 0` },
  { table: "Task", column: "description", ddl: `ALTER TABLE "Task" ADD COLUMN "description" TEXT NOT NULL DEFAULT ''` },
  { table: "Task", column: "createdBy", ddl: `ALTER TABLE "Task" ADD COLUMN "createdBy" TEXT NOT NULL DEFAULT ''` },
  { table: "Task", column: "priority", ddl: `ALTER TABLE "Task" ADD COLUMN "priority" TEXT NOT NULL DEFAULT 'normal'` },
  { table: "Task", column: "createdById", ddl: `ALTER TABLE "Task" ADD COLUMN "createdById" TEXT NOT NULL DEFAULT ''` },
  { table: "Task", column: "doneBy", ddl: `ALTER TABLE "Task" ADD COLUMN "doneBy" TEXT NOT NULL DEFAULT ''` },
];

/**
 * Новые таблицы — тот же принцип: IF NOT EXISTS, ничего существующего не
 * трогаем. SQL — ровно то, что генерирует Prisma для этих моделей
 * (prisma migrate diff), чтобы база не отличалась от схемы.
 */
const TABLES: Array<{ table: string; ddl: string[] }> = [
  { table: "TaskBoard", ddl: [`CREATE TABLE IF NOT EXISTS "TaskBoard" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`] },
  { table: "TaskColumn", ddl: [`CREATE TABLE IF NOT EXISTS "TaskColumn" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "boardId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "isDone" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "TaskColumn_boardId_fkey" FOREIGN KEY ("boardId") REFERENCES "TaskBoard" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`, `CREATE INDEX IF NOT EXISTS "TaskColumn_boardId_idx" ON "TaskColumn"("boardId")`] },
  { table: "TaskComment", ddl: [`CREATE TABLE IF NOT EXISTS "TaskComment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "taskId" TEXT NOT NULL,
    "authorName" TEXT NOT NULL,
    "authorId" TEXT NOT NULL DEFAULT '',
    "body" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TaskComment_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`, `CREATE INDEX IF NOT EXISTS "TaskComment_taskId_idx" ON "TaskComment"("taskId")`] },
  { table: "TaskFile", ddl: [`CREATE TABLE IF NOT EXISTS "TaskFile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "taskId" TEXT NOT NULL,
    "commentId" TEXT,
    "file" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TaskFile_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TaskFile_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "TaskComment" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`, `CREATE INDEX IF NOT EXISTS "TaskFile_taskId_idx" ON "TaskFile"("taskId")`] },
  { table: "TaskMember", ddl: [`CREATE TABLE IF NOT EXISTS "TaskMember" (
    "taskId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    PRIMARY KEY ("taskId", "userId"),
    CONSTRAINT "TaskMember_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TaskMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`, `CREATE INDEX IF NOT EXISTS "TaskMember_userId_idx" ON "TaskMember"("userId")`] },
];

let done: Promise<void> | null = null;

export function ensureSchema(): Promise<void> {
  done ??= (async () => {
    for (const t of TABLES) {
      try {
        for (const sql of t.ddl) await prisma.$executeRawUnsafe(sql);
      } catch (e) {
        console.error(`[schema] таблица ${t.table}:`, (e as Error).message);
      }
    }
    for (const c of COLUMNS) {
      try {
        const cols = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info("${c.table}")`);
        if (cols.length === 0 || cols.some(x => x.name === c.column)) continue;
        await prisma.$executeRawUnsafe(c.ddl);
        console.log(`[schema] добавлена колонка ${c.table}.${c.column}`);
      } catch (e) {
        // Не роняем запуск: вторая копия процесса могла добавить колонку
        // одновременно с нами, а остальное приложение работает и без этого
        console.error(`[schema] ${c.table}.${c.column}:`, (e as Error).message);
      }
    }
  })();
  return done;
}
