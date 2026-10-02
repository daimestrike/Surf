/**
 * Архив документов карточки — общий для заявки и резидента.
 *
 * Файлы лежат в uploads/documents, в базе — запись Document с видом, названием
 * и исходным именем файла. Один файл на диске может быть нужен сразу нескольким
 * записям: договор заявки при входе в клуб становится документом резидента, а
 * слоты «договор/счёт» самой заявки на него тоже ссылаются. Поэтому файл
 * стираем только тогда, когда на него не ссылается уже никто.
 */

import { writeFile, unlink } from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { prisma } from "./prisma";
import { ALLOWED_DOCUMENT_TYPES, MAX_DOCUMENT_BYTES, uploadsDir, uploadPath } from "./uploads";

export const DOC_KINDS = [
  { key: "contract", label: "Договор" },
  { key: "invoice", label: "Счёт" },
  { key: "act", label: "Акт" },
  { key: "addendum", label: "Допсоглашение" },
  { key: "other", label: "Другое" },
] as const;

export type DocKind = (typeof DOC_KINDS)[number]["key"];

export const docKindLabel = (k: string) => DOC_KINDS.find(d => d.key === k)?.label ?? "Документ";
export const isDocKind = (k: unknown): k is DocKind => DOC_KINDS.some(d => d.key === k);

export class DocumentError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

/** Сохраняет загруженный файл на диск. Возвращает имя файла в хранилище */
export async function storeUpload(file: File, kind: string): Promise<{ name: string; size: number; originalName: string }> {
  const ext = ALLOWED_DOCUMENT_TYPES[file.type];
  if (!ext) throw new DocumentError("Подойдёт PDF, DOC/DOCX, XLS/XLSX, JPG или PNG");
  if (file.size > MAX_DOCUMENT_BYTES) throw new DocumentError("Файл больше 20 МБ");
  const name = `${isDocKind(kind) ? kind : "other"}-${randomUUID()}.${ext}`;
  await writeFile(path.join(uploadsDir("documents"), name), Buffer.from(await file.arrayBuffer()));
  return { name, size: file.size, originalName: String(file.name || "").slice(0, 200) };
}

/** Стирает файл с диска, если на него больше никто не ссылается */
export async function unlinkIfOrphan(fileName: string | null | undefined): Promise<void> {
  if (!fileName) return;
  const [docs, leads, users] = await Promise.all([
    prisma.document.count({ where: { file: fileName } }),
    prisma.lead.count({ where: { OR: [{ contractFile: fileName }, { invoiceFile: fileName }] } }),
    prisma.user.count({ where: { OR: [{ contractFile: fileName }, { invoiceFile: fileName }] } }),
  ]);
  if (docs + leads + users > 0) return;
  const p = uploadPath(fileName, "documents");
  if (p) await unlink(p).catch(() => {});
}

/** Название по умолчанию: «Договор от 02.10.2026» */
export function defaultTitle(kind: string, when = new Date()): string {
  return `${docKindLabel(kind)} от ${when.toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" })}`;
}
