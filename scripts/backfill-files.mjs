/**
 * То же, что backfill-files.ts, но на чистом node — для сервера.
 *
 * На проде лежит node_modules, синхронизированный с рабочей машины, и esbuild
 * там от macOS: tsx не запускается. Поэтому разовый скрипт продублирован без
 * сборки. Запуск:
 *
 *   cd /opt/wbsurf && node scripts/backfill-files.mjs <токен старого бота>
 */
import { PrismaClient } from "@prisma/client";
import { writeFileSync, mkdirSync, existsSync } from "fs";
import { randomUUID } from "crypto";
import path from "path";

const prisma = new PrismaClient();

/** Каталог загрузок — соседний с файлом базы, как в src/lib/uploads.ts */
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

async function download(fileId, token, kind) {
  try {
    const metaRes = await fetch(
      `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`
    );
    const meta = await metaRes.json();
    if (!meta.ok) return { error: meta.description };

    const filePath = meta.result.file_path;
    const fileRes = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`);
    if (!fileRes.ok) return { error: `HTTP ${fileRes.status}` };

    const buf = Buffer.from(await fileRes.arrayBuffer());
    const ext = (path.extname(filePath) || ".bin").toLowerCase().replace(/[^.a-z0-9]/g, "");
    const fileName = `${randomUUID()}${ext}`;
    writeFileSync(path.join(uploadsDir(kind), fileName), buf);
    return { fileName, size: buf.byteLength };
  } catch (e) {
    return { error: e.message };
  }
}

async function main() {
  const token = process.argv[2] || process.env.BOT_TOKEN || "";
  if (!token) {
    console.error("Нужен токен: node scripts/backfill-files.mjs <токен>");
    process.exit(1);
  }

  const me = await fetch(`https://api.telegram.org/bot${token}/getMe`).then(r => r.json());
  if (!me.ok) {
    console.error("Токен не подошёл:", me.description);
    process.exit(1);
  }
  console.log(`Бот: @${me.result.username} (${me.result.id})\n`);

  let ok = 0;
  let failed = 0;

  const regs = await prisma.eventRegistration.findMany({
    where: { proofFileId: { not: null }, proofFile: null },
    select: { id: true, proofFileId: true },
  });
  console.log(`Чеков без копии: ${regs.length}`);
  for (const reg of regs) {
    const r = await download(reg.proofFileId, token, "proofs");
    if (r.fileName) {
      await prisma.eventRegistration.update({ where: { id: reg.id }, data: { proofFile: r.fileName } });
      console.log(`  ✓ чек ${reg.id} → ${r.fileName} (${r.size} б)`);
      ok++;
    } else {
      console.log(`  ✗ чек ${reg.id} — ${r.error}`);
      failed++;
    }
  }

  const msgs = await prisma.dialogMessage.findMany({
    where: { fileId: { not: null }, file: null },
    select: { id: true, fileId: true },
  });
  console.log(`\nФайлов в диалогах без копии: ${msgs.length}`);
  for (const msg of msgs) {
    const r = await download(msg.fileId, token, "dialogs");
    if (r.fileName) {
      await prisma.dialogMessage.update({ where: { id: msg.id }, data: { file: r.fileName } });
      console.log(`  ✓ файл ${msg.id} → ${r.fileName} (${r.size} б)`);
      ok++;
    } else {
      console.log(`  ✗ файл ${msg.id} — ${r.error}`);
      failed++;
    }
  }

  console.log(`\nИтог: сохранено ${ok}, не удалось ${failed}`);
}

main()
  .catch(e => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
