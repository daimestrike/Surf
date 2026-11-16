import { mkdirSync, existsSync } from "fs";
import path from "path";
import { isHttpUrl } from "./user-input";

/**
 * Файлы, которые мы храним сами: картинки оплаты (QR, реквизиты) и чеки резидентов.
 *
 * Кладём рядом с базой (в /opt/wbsurf/data), а не внутрь сборки: деплой
 * перезаписывает каталог приложения целиком, и файлы бы исчезали при каждой выкатке.
 */

/** Виды хранимых файлов — каждому свой подкаталог */
export type UploadKind = "payments" | "proofs" | "dialogs" | "video-notes" | "documents" | "tasks" | "avatars" | "app";

/** Договоры и счета: PDF, DOCX, картинки */
export const ALLOWED_DOCUMENT_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "image/jpeg": "jpg",
  "image/png": "png",
  // Сверки, расчёты, реестры платежей — их тоже хранят в карточке
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;

/**
 * Вложения задач: всё, что носят коллеге, — скриншоты, макеты, таблицы,
 * презентации, архивы. Расширение берём из этого списка, а не из имени файла
 */
export const ALLOWED_TASK_FILE_TYPES: Record<string, string> = {
  ...ALLOWED_DOCUMENT_TYPES,
  "image/webp": "webp",
  "image/gif": "gif",
  "text/plain": "txt",
  "text/csv": "csv",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/zip": "zip",
  "video/mp4": "mp4",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
};
export const MAX_TASK_FILE_BYTES = 25 * 1024 * 1024;
export const ALLOWED_IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** Каталог с загрузками — соседний с файлом базы */
export function uploadsDir(kind: UploadKind = "payments"): string {
  const url = process.env.DATABASE_URL || "file:./dev.db";
  const dbFile = url.replace("file:", "");
  const base = path.isAbsolute(dbFile) ? path.dirname(dbFile) : path.join(process.cwd(), path.dirname(dbFile));
  const dir = path.join(base, "uploads", kind);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

/** Путь к файлу по имени. Имя чистим, чтобы нельзя было выйти из каталога. */
export function uploadPath(fileName: string, kind: UploadKind = "payments"): string | null {
  const safe = path.basename(String(fileName ?? "")).trim();
  if (!safe || !/^[A-Za-z0-9._-]+$/.test(safe)) return null;
  return path.join(uploadsDir(kind), safe);
}

/** Публичный адрес картинки внутри панели */
export function uploadUrl(fileName: string): string {
  return `/api/payment-image/${fileName}`;
}

/** Загруженная нами картинка (в отличие от внешней ссылки) */
export function isUploadedImage(url: string | null | undefined): boolean {
  return !!url && url.startsWith("/api/payment-image/");
}

/**
 * Откуда бот возьмёт картинку оплаты: внешнюю ссылку отдаём Telegram как есть,
 * загруженный через панель файл читаем с диска — он лежит рядом с базой.
 * Телеграм не умеет ходить по нашему относительному /api/payment-image/…,
 * поэтому такую картинку обязательно нужно пропустить через эту функцию.
 */
export function photoSource(imageUrl: string | null | undefined) {
  if (!imageUrl) return null;
  if (isHttpUrl(imageUrl)) return { url: imageUrl };

  if (isUploadedImage(imageUrl)) {
    const file = uploadPath(imageUrl.replace("/api/payment-image/", ""));
    if (file && existsSync(file)) return { source: file };
  }
  return null;
}
