/**
 * Разовое скачивание старых файлов из Telegram себе на диск.
 *
 * Зачем: file_id принадлежит конкретному боту. После смены токена панель больше
 * не может забрать ни чеки, ни файлы из диалогов — Telegram отвечает
 * «wrong file_id». Пока старый бот жив, файлы можно перекачать его токеном.
 *
 * Запуск:  npx tsx scripts/backfill-files.ts <токен старого бота>
 * Токен можно не передавать — тогда берётся BOT_TOKEN из окружения.
 */
import { PrismaClient } from "@prisma/client";
import { downloadTelegramFile } from "../src/lib/tg-download";

const prisma = new PrismaClient();

async function main() {
  const token = process.argv[2] || process.env.BOT_TOKEN || "";
  if (!token) {
    console.error("Нужен токен бота: npx tsx scripts/backfill-files.ts <токен>");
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

  // ── Чеки оплаты ────────────────────────────────────────────────────────────
  const regs = await prisma.eventRegistration.findMany({
    where: { proofFileId: { not: null }, proofFile: null },
    select: { id: true, proofFileId: true },
  });
  console.log(`Чеков без копии: ${regs.length}`);

  for (const reg of regs) {
    const saved = await downloadTelegramFile(reg.proofFileId!, token, "proofs");
    if (saved) {
      await prisma.eventRegistration.update({
        where: { id: reg.id },
        data: { proofFile: saved.fileName },
      });
      console.log(`  ✓ чек ${reg.id} → ${saved.fileName} (${saved.size} б)`);
      ok++;
    } else {
      console.log(`  ✗ чек ${reg.id} — не отдался`);
      failed++;
    }
  }

  // ── Файлы из диалогов ──────────────────────────────────────────────────────
  const msgs = await prisma.dialogMessage.findMany({
    where: { fileId: { not: null }, file: null },
    select: { id: true, fileId: true },
  });
  console.log(`\nФайлов в диалогах без копии: ${msgs.length}`);

  for (const msg of msgs) {
    const saved = await downloadTelegramFile(msg.fileId!, token, "dialogs");
    if (saved) {
      await prisma.dialogMessage.update({ where: { id: msg.id }, data: { file: saved.fileName } });
      console.log(`  ✓ файл ${msg.id} → ${saved.fileName} (${saved.size} б)`);
      ok++;
    } else {
      console.log(`  ✗ файл ${msg.id} — не отдался`);
      failed++;
    }
  }

  console.log(`\nИтог: сохранено ${ok}, не удалось ${failed}`);
}

main()
  .catch(e => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
