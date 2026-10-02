import { execFile } from "child_process";
import { existsSync, readFileSync } from "fs";
import path from "path";
import { promisify } from "util";

const run = promisify(execFile);

/** Путь к файлу базы */
export function dbPath(): string {
  const url = process.env.DATABASE_URL || "file:./dev.db";
  const file = url.replace("file:", "");
  return path.isAbsolute(file) ? file : path.join(process.cwd(), file);
}

export interface Backup {
  data: Buffer;
  fileName: string;
  contentType: string;
  /** Попали ли в архив загруженные файлы (чеки, картинки оплаты) */
  withFiles: boolean;
}

/**
 * Бэкап: база вместе с загруженными файлами.
 *
 * Раньше отдавался только .db, а чеки и картинки оплаты лежат отдельными
 * файлами на диске — из бэкапа они выпадали. Пакуем каталог целиком.
 * Если tar недоступен, возвращаем базу как раньше — лучше так, чем ничего.
 */
export async function makeBackup(): Promise<Backup | null> {
  const db = dbPath();
  if (!existsSync(db)) return null;

  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const dir = path.dirname(db);
  const uploads = path.join(dir, "uploads");

  if (existsSync(uploads)) {
    try {
      const { stdout } = await run(
        "tar",
        ["-czf", "-", "-C", dir, path.basename(db), "uploads"],
        { encoding: "buffer", maxBuffer: 512 * 1024 * 1024 }
      );
      return {
        data: stdout as unknown as Buffer,
        fileName: `wbsurf-backup-${stamp}.tar.gz`,
        contentType: "application/gzip",
        withFiles: true,
      };
    } catch (e) {
      console.error("[backup] не удалось собрать архив, отдаём только базу:", (e as Error).message);
    }
  }

  return {
    data: readFileSync(db),
    fileName: `wbsurf-backup-${stamp}.db`,
    contentType: "application/octet-stream",
    withFiles: false,
  };
}
