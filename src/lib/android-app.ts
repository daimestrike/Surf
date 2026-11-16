/**
 * Приложение клуба для Android, которое раздаём ссылкой.
 *
 * Пока приложения нет в Google Play, резиденту отправляют ссылку
 * surf.bau4you.co/android: там кнопка «Скачать» и как установить.
 *
 * Файл лежит рядом с базой (uploads/app), а не в public/: выкладка панели
 * перезаписывает public/, а APK обновляется отдельно, когда выходит новая
 * версия (scripts/publish-apk.sh). Рядом — android.json с версией, чтобы
 * не разбирать APK на каждый запрос.
 */
import { existsSync, readFileSync, statSync } from "fs";
import path from "path";
import { uploadsDir } from "./uploads";

export interface AndroidRelease {
  /** Имя файла в uploads/app: Kvantum-1.0.1.apk */
  file: string;
  versionName: string;
  versionCode: number;
  size: number;
  sha256: string;
  publishedAt: string;
}

/** Адрес страницы, который отправляют людям */
export const ANDROID_PAGE = "/android";
/** Прямая ссылка на файл */
export const ANDROID_DOWNLOAD = "/android/download";

const MANIFEST = "android.json";

/** Текущая версия или null, если APK ещё не выложен (или файл пропал) */
export function currentRelease(): (AndroidRelease & { filePath: string }) | null {
  try {
    const dir = uploadsDir("app");
    const meta = JSON.parse(readFileSync(path.join(dir, MANIFEST), "utf8")) as AndroidRelease;
    const safe = path.basename(String(meta.file ?? ""));
    if (!/^[A-Za-z0-9._-]+\.apk$/.test(safe)) return null;
    const filePath = path.join(dir, safe);
    if (!existsSync(filePath)) return null;
    return { ...meta, file: safe, size: statSync(filePath).size, filePath };
  } catch {
    return null;
  }
}

/** «3,9 МБ» */
export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} МБ`;
}

/** Текст, который менеджер вставляет в мессенджер вместе со ссылкой */
export function inviteText(pageUrl: string): string {
  return [
    "Приложение клуба «Квантум» для Android:",
    pageUrl,
    "",
    "Скачайте и откройте файл. Вход — по номеру телефона, код придёт в Telegram от бота клуба.",
  ].join("\n");
}
