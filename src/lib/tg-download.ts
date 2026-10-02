import { writeFileSync } from "fs";
import { randomUUID } from "crypto";
import path from "path";
import { uploadPath, type UploadKind } from "./uploads";

/**
 * Скачивание файла из Telegram себе на диск.
 *
 * Зачем: file_id принадлежит конкретному боту. Стоит сменить токен — и все
 * ранее полученные чеки перестают открываться (Telegram отвечает «wrong file_id»).
 * Плюс ссылка, которую отдаёт getFile, живёт около часа. Поэтому чек забираем
 * сразу и дальше показываем со своего диска.
 */

/** Telegram отдаёт по HTTP не больше 20 МБ */
const MAX_BYTES = 20 * 1024 * 1024;

export interface DownloadedFile {
  /** Имя файла на диске — его и кладём в базу */
  fileName: string;
  size: number;
}

/**
 * Забирает файл по file_id и кладёт в каталог загрузок.
 * Возвращает null, если Telegram файл не отдал — вызывающий решает, что делать.
 */
export async function downloadTelegramFile(
  fileId: string,
  token: string,
  kind: UploadKind = "proofs"
): Promise<DownloadedFile | null> {
  if (!fileId || !token) return null;

  try {
    const metaRes = await fetch(
      `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`
    );
    const meta = await metaRes.json();
    if (!meta.ok) {
      console.error("[tg-download] getFile отказал:", meta.description);
      return null;
    }

    const filePath: string = meta.result.file_path;
    if (typeof meta.result.file_size === "number" && meta.result.file_size > MAX_BYTES) {
      console.error("[tg-download] файл больше 20 МБ, пропускаем:", meta.result.file_size);
      return null;
    }

    const fileRes = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`);
    if (!fileRes.ok) {
      console.error("[tg-download] не удалось скачать файл, код", fileRes.status);
      return null;
    }

    const buf = Buffer.from(await fileRes.arrayBuffer());
    if (buf.byteLength > MAX_BYTES) return null;

    // Расширение решает, покажет ли панель превью. Путь от Telegram часто идёт
    // без расширения (photos/file_16), поэтому смотрим на само содержимое,
    // а путь используем только как подсказку.
    const ext = sniffExtension(buf) || normalizeExt(path.extname(filePath)) || ".bin";
    const fileName = `${randomUUID()}${ext}`;
    const dest = uploadPath(fileName, kind);
    if (!dest) return null;

    writeFileSync(dest, buf);
    return { fileName, size: buf.byteLength };
  } catch (e) {
    console.error("[tg-download] сорвалось:", (e as Error).message);
    return null;
  }
}

const normalizeExt = (ext: string) => {
  const clean = ext.toLowerCase().replace(/[^.a-z0-9]/g, "");
  return clean.length > 1 ? clean : "";
};

/**
 * Расширение по сигнатуре файла. Telegram отдаёт file_path вида
 * «photos/file_16» — без расширения панель считала бы картинку неизвестным
 * файлом и показывала ссылку вместо превью.
 */
export function sniffExtension(buf: Buffer): string | null {
  const startsWith = (...bytes: number[]) => bytes.every((b, i) => buf[i] === b);

  if (startsWith(0xff, 0xd8, 0xff)) return ".jpg";
  if (startsWith(0x89, 0x50, 0x4e, 0x47)) return ".png";
  if (startsWith(0x47, 0x49, 0x46)) return ".gif";
  if (startsWith(0x25, 0x50, 0x44, 0x46)) return ".pdf";
  // RIFF....WEBP
  if (startsWith(0x52, 0x49, 0x46, 0x46) && buf.subarray(8, 12).toString() === "WEBP") return ".webp";
  // ....ftypheic / ftypheix / ftypmif1 — контейнер HEIF с айфона
  if (buf.subarray(4, 8).toString() === "ftyp") {
    const brand = buf.subarray(8, 12).toString();
    if (brand.startsWith("hei") || brand.startsWith("mif")) return ".heic";
  }
  return null;
}

/** Тип содержимого по расширению — этого хватает для чеков */
export function contentTypeByName(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  const map: Record<string, string> = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".heic": "image/heic",
    ".heif": "image/heif",
    ".pdf": "application/pdf",
  };
  return map[ext] || "application/octet-stream";
}

/** Картинку панель показывает превью, остальное — ссылкой */
export function isImageName(fileName: string | null | undefined): boolean {
  if (!fileName) return false;
  return contentTypeByName(fileName).startsWith("image/");
}
