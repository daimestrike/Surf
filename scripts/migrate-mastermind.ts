/**
 * Additive SQLite migration. Requires an explicit DATABASE_URL and an existing
 * application database. VACUUM INTO creates a consistent, unique backup before
 * DDL. Existing application tables and rows are never rewritten.
 */
import { PrismaClient, type Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

const TABLES = new Set(["MastermindMeeting", "MastermindRegistration", "MastermindGuest", "MastermindInvoice", "MastermindPayment"]);
type Column = { name: string; type: string; notnull: number | bigint; dflt_value: string | null; pk: number | bigint };
type ExpectedColumn = { name: string; type: string; required: boolean; defaultValue: string | null; primary: boolean };
type ForeignKey = { table: string; from: string; to: string; on_update: string; on_delete: string };
type TableDDL = { kind: "table"; name: string; sql: string; columns: ExpectedColumn[]; foreignKeys: ForeignKey[] };
type IndexDDL = { kind: "index"; name: string; table: string; sql: string; unique: boolean; columns: string[] };
type DDL = TableDDL | IndexDDL;
type QueryClient = Pick<Prisma.TransactionClient, "$queryRawUnsafe">;

function quoted(value: string): string { return `"${value.replace(/"/g, '""')}"`; }
function normalizedDefault(value: string | null): string | null {
  if (value === null) return null;
  let result = value.trim();
  while (result.startsWith("(") && result.endsWith(")")) result = result.slice(1, -1).trim();
  if (/^true$/i.test(result)) return "1";
  if (/^false$/i.test(result)) return "0";
  return /^current_timestamp$/i.test(result) ? "CURRENT_TIMESTAMP" : result;
}

function parseDDL(source: string): DDL[] {
  const statements = source.replace(/^\s*--.*$/gm, "").split(";").map(s => s.trim()).filter(Boolean);
  const ddl: DDL[] = statements.map(statement => {
    const table = /^CREATE TABLE IF NOT EXISTS "([^"]+)" \(([\s\S]+)\)$/.exec(statement);
    if (table) {
      const [, name, body] = table;
      if (!TABLES.has(name)) throw new Error(`SQL содержит недопустимую таблицу: ${name}`);
      const columns: ExpectedColumn[] = [];
      const foreignKeys: ForeignKey[] = [];
      for (const raw of body.split("\n").map(line => line.trim().replace(/,$/, "")).filter(Boolean)) {
        const column = /^"([^"]+)" (TEXT|INTEGER|BOOLEAN|DATETIME)(.*)$/.exec(raw);
        if (column) {
          columns.push({ name: column[1], type: column[2], required: /\bNOT NULL\b/.test(column[3]),
            primary: /\bPRIMARY KEY\b/.test(column[3]), defaultValue: /\bDEFAULT (.+)$/.exec(column[3])?.[1] ?? null });
          continue;
        }
        const fk = /^CONSTRAINT "[^"]+" FOREIGN KEY \("([^"]+)"\) REFERENCES "([^"]+)" \("([^"]+)"\) ON DELETE (SET NULL|RESTRICT|CASCADE) ON UPDATE (SET NULL|RESTRICT|CASCADE)$/.exec(raw);
        if (!fk) throw new Error(`Неизвестная строка SQL для ${name}`);
        foreignKeys.push({ from: fk[1], table: fk[2], to: fk[3], on_delete: fk[4], on_update: fk[5] });
      }
      if (!columns.length) throw new Error(`SQL не описывает колонки ${name}`);
      return { kind: "table", name, sql: `${statement};`, columns, foreignKeys };
    }
    const index = /^CREATE (UNIQUE )?INDEX IF NOT EXISTS "([^"]+)" ON "([^"]+)"\(([^)]+)\)$/.exec(statement);
    if (!index || !TABLES.has(index[3])) throw new Error("SQL должен содержать только CREATE TABLE/INDEX IF NOT EXISTS таблиц мастермайнда");
    const columns = index[4].split(",").map(column => {
      const match = /^"([^"]+)"$/.exec(column.trim());
      if (!match) throw new Error(`Неподдерживаемое определение индекса ${index[2]}`);
      return match[1];
    });
    return { kind: "index", name: index[2], table: index[3], sql: `${statement};`, unique: !!index[1], columns };
  });
  const tables = ddl.filter((item): item is TableDDL => item.kind === "table");
  if (tables.length !== TABLES.size || new Set(tables.map(item => item.name)).size !== TABLES.size) throw new Error("SQL должен содержать все семь таблиц мастермайнда ровно один раз");
  if (new Set(ddl.map(item => `${item.kind}:${item.name}`)).size !== ddl.length) throw new Error("SQL содержит повторные определения");
  return ddl;
}

async function validateExistingSchema(db: QueryClient, ddl: DDL[], requireAll = false): Promise<void> {
  for (const expected of ddl) {
    const [existing] = await db.$queryRawUnsafe<Array<{ type: string; tbl_name: string }>>(
      "SELECT type, tbl_name FROM sqlite_master WHERE name = ?", expected.name);
    if (!existing) {
      if (requireAll) throw new Error(`После миграции отсутствует ${expected.name}`);
      continue;
    }
    if (existing.type !== expected.kind || (expected.kind === "index" && existing.tbl_name !== expected.table)) throw new Error(`Объект ${expected.name} существует с другим назначением`);
    if (expected.kind === "table") {
      const actual = await db.$queryRawUnsafe<Column[]>(`PRAGMA table_info(${quoted(expected.name)})`);
      const mismatch = actual.length !== expected.columns.length || expected.columns.some(column => {
        const found = actual.find(item => item.name === column.name);
        return !found || found.type.toUpperCase() !== column.type || Boolean(Number(found.notnull)) !== column.required ||
          Boolean(Number(found.pk)) !== column.primary || normalizedDefault(found.dflt_value) !== normalizedDefault(column.defaultValue);
      });
      if (mismatch) throw new Error(`Таблица ${expected.name} отличается от ожидаемой схемы. Изменения не применены: нужна отдельная проверенная миграция`);
      const keys = await db.$queryRawUnsafe<ForeignKey[]>(`PRAGMA foreign_key_list(${quoted(expected.name)})`);
      const signature = (key: ForeignKey) => JSON.stringify([key.table, key.from, key.to, key.on_update, key.on_delete]);
      if (keys.length !== expected.foreignKeys.length || expected.foreignKeys.some(key => !keys.some(actualKey => signature(actualKey) === signature(key)))) {
        throw new Error(`Внешние ключи ${expected.name} отличаются от ожидаемой схемы`);
      }
    } else {
      const indexes = await db.$queryRawUnsafe<Array<{ name: string; unique: number | bigint; partial: number | bigint }>>(`PRAGMA index_list(${quoted(expected.table)})`);
      const index = indexes.find(item => item.name === expected.name);
      const columns = await db.$queryRawUnsafe<Array<{ name: string; desc: number | bigint; key: number | bigint; coll: string }>>(`PRAGMA index_xinfo(${quoted(expected.name)})`);
      const keyColumns = columns.filter(item => Number(item.key) === 1);
      if (!index || Boolean(Number(index.unique)) !== expected.unique || Number(index.partial) !== 0 ||
          JSON.stringify(keyColumns.map(column => column.name)) !== JSON.stringify(expected.columns) || keyColumns.some(column => Number(column.desc) !== 0 || column.coll !== "BINARY")) {
        throw new Error(`Индекс ${expected.name} отличается от ожидаемой схемы`);
      }
    }
  }
}

async function main() {
  const raw = process.env.DATABASE_URL?.trim();
  if (!raw?.startsWith("file:")) throw new Error("Явно задайте DATABASE_URL=file:/полный/путь/к/существующей.db");
  const [file, ...query] = raw.slice(5).split("?");
  if (!file || file === ":memory:") throw new Error("Миграция требует существующую SQLite базу на диске");
  const databasePath = path.resolve(process.cwd(), "prisma", decodeURIComponent(file));
  if (!(await stat(databasePath)).isFile()) throw new Error("DATABASE_URL должен указывать на существующий файл базы");
  const ddl = parseDDL(await readFile(path.resolve(process.cwd(), "integrations/mastermind-schema.sql"), "utf8"));
  const db = new PrismaClient({ datasourceUrl: `file:${databasePath}${query.length ? `?${query.join("?")}` : ""}` });
  try {
    const userColumns = await db.$queryRawUnsafe<Column[]>('PRAGMA table_info("User")');
    if (!userColumns.some(column => column.name === "id" && Number(column.pk) === 1)) throw new Error("В базе нет базовой таблицы User с первичным ключом id");
    const groupColumns = await db.$queryRawUnsafe<Column[]>('PRAGMA table_info("ClubGroup")');
    if (!groupColumns.some(column => column.name === "id" && Number(column.pk) === 1)) throw new Error("В базе нет таблицы ClubGroup");
    await validateExistingSchema(db, ddl);
    const backupDirectory = path.resolve(process.env.MASTERMIND_BACKUP_DIR || path.join(path.dirname(databasePath), "backups"));
    await mkdir(backupDirectory, { recursive: true, mode: 0o700 });
    const backup = path.join(backupDirectory, `${path.basename(databasePath)}.before-mastermind.${new Date().toISOString().replace(/[:.]/g, "-")}.${randomUUID()}.db`);
    // VACUUM INTO fails if the destination already exists; a backup is never overwritten.
    await db.$executeRawUnsafe(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
    await chmod(backup, 0o600);
    if (!(await stat(backup)).size) throw new Error("Резервная копия пуста: миграция отменена");
    console.log(`Резервная копия перед миграцией: ${backup}`);
    await db.$transaction(async tx => {
      await validateExistingSchema(tx, ddl);
      for (const statement of ddl) await tx.$executeRawUnsafe(statement.sql);
      await validateExistingSchema(tx, ddl, true);
    }, { maxWait: 30_000, timeout: 30_000 });
    console.log("Схема мастермайндов готова. Существующие таблицы и платежи сохранены. Повторный запуск допустим.");
  } finally { await db.$disconnect(); }
}

main().catch(error => { console.error(error instanceof Error ? error.message : "Миграция мастермайндов не выполнена"); process.exitCode = 1; });
