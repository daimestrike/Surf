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
  { table: "Admin", column: "canSeeAnalytics", ddl: `ALTER TABLE "Admin" ADD COLUMN "canSeeAnalytics" BOOLEAN NOT NULL DEFAULT false` },
];

let done: Promise<void> | null = null;

export function ensureSchema(): Promise<void> {
  done ??= (async () => {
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
