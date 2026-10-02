/**
 * Переименовывает сохранённые файлы, у которых расширение не определилось.
 *
 * Telegram отдаёт file_path вида «photos/file_16» — без расширения. Такие файлы
 * легли как .bin, и панель считала их неизвестными: вместо превью показывала
 * ссылку. Тип определяем по сигнатуре и правим имя в базе.
 *
 * Запуск: cd /opt/wbsurf && node scripts/fix-file-extensions.mjs
 */
import { PrismaClient } from "@prisma/client";
import { readFileSync, renameSync, existsSync, mkdirSync } from "fs";
import path from "path";

const prisma = new PrismaClient();

function uploadsDir(kind) {
  const url = process.env.DATABASE_URL || "file:./dev.db";
  const dbFile = url.replace("file:", "");
  const base = path.isAbsolute(dbFile)
    ? path.dirname(dbFile)
    : path.join(process.cwd(), path.dirname(dbFile));
  const dir = path.join(base, "uploads", kind);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

function sniffExtension(buf) {
  const at = (...b) => b.every((x, i) => buf[i] === x);
  if (at(0xff, 0xd8, 0xff)) return ".jpg";
  if (at(0x89, 0x50, 0x4e, 0x47)) return ".png";
  if (at(0x47, 0x49, 0x46)) return ".gif";
  if (at(0x25, 0x50, 0x44, 0x46)) return ".pdf";
  if (at(0x52, 0x49, 0x46, 0x46) && buf.subarray(8, 12).toString() === "WEBP") return ".webp";
  if (buf.subarray(4, 8).toString() === "ftyp") {
    const brand = buf.subarray(8, 12).toString();
    if (brand.startsWith("hei") || brand.startsWith("mif")) return ".heic";
  }
  return null;
}

/** Возвращает новое имя файла или null, если менять нечего */
function retype(fileName, kind) {
  if (path.extname(fileName).toLowerCase() !== ".bin") return null;
  const dir = uploadsDir(kind);
  const from = path.join(dir, fileName);
  if (!existsSync(from)) return null;

  const ext = sniffExtension(readFileSync(from));
  if (!ext) return null;

  const next = path.basename(fileName, ".bin") + ext;
  renameSync(from, path.join(dir, next));
  return next;
}

async function main() {
  let fixed = 0;

  for (const reg of await prisma.eventRegistration.findMany({
    where: { proofFile: { endsWith: ".bin" } },
    select: { id: true, proofFile: true },
  })) {
    const next = retype(reg.proofFile, "proofs");
    if (next) {
      await prisma.eventRegistration.update({ where: { id: reg.id }, data: { proofFile: next } });
      console.log(`  ✓ чек ${reg.id}: ${reg.proofFile} → ${next}`);
      fixed++;
    }
  }

  for (const msg of await prisma.dialogMessage.findMany({
    where: { file: { endsWith: ".bin" } },
    select: { id: true, file: true },
  })) {
    const next = retype(msg.file, "dialogs");
    if (next) {
      await prisma.dialogMessage.update({ where: { id: msg.id }, data: { file: next } });
      console.log(`  ✓ файл ${msg.id}: ${msg.file} → ${next}`);
      fixed++;
    }
  }

  console.log(`\nИсправлено: ${fixed}`);
}

main()
  .catch(e => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
