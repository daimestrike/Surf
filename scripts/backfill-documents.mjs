/**
 * Разовый перенос договоров и счетов в архив документов (модель Document).
 *
 * До архива у резидента было два слота — User.contractFile / invoiceFile, а
 * у вошедших раньше резидентов документы так и лежали только в заявке. Здесь
 * всё это становится записями архива. Файлы на диске не трогаем — записи
 * ссылаются на те же имена. Повторный запуск ничего не дублирует.
 *
 *   node scripts/backfill-documents.mjs          — показать, что будет
 *   node scripts/backfill-documents.mjs --apply  — записать
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");

const plan = [];
const add = (row) => plan.push(row);

const users = await prisma.user.findMany({
  where: { OR: [{ contractFile: { not: null } }, { invoiceFile: { not: null } }] },
  select: { id: true, firstName: true, lastName: true, contractFile: true, contractSentAt: true, invoiceFile: true, invoiceSentAt: true },
});
for (const u of users) {
  if (u.contractFile) add({ userId: u.id, leadId: null, kind: "contract", title: "Договор", file: u.contractFile, sentAt: u.contractSentAt, who: `${u.firstName} ${u.lastName ?? ""}` });
  if (u.invoiceFile) add({ userId: u.id, leadId: null, kind: "invoice", title: "Счёт", file: u.invoiceFile, sentAt: u.invoiceSentAt, who: `${u.firstName} ${u.lastName ?? ""}` });
}

const leads = await prisma.lead.findMany({
  where: { OR: [{ contractFile: { not: null } }, { invoiceFile: { not: null } }] },
  select: { id: true, userId: true, firstName: true, lastName: true, contractFile: true, contractSentAt: true, invoiceFile: true, invoiceSentAt: true },
});
for (const l of leads) {
  // Заявка ещё в воронке — её договор и счёт живут в слотах, в архив не нужно
  if (!l.userId) continue;
  if (l.contractFile) add({ userId: l.userId, leadId: l.id, kind: "contract", title: "Договор (из заявки)", file: l.contractFile, sentAt: l.contractSentAt, who: `${l.firstName} ${l.lastName ?? ""}` });
  if (l.invoiceFile) add({ userId: l.userId, leadId: l.id, kind: "invoice", title: "Счёт (из заявки)", file: l.invoiceFile, sentAt: l.invoiceSentAt, who: `${l.firstName} ${l.lastName ?? ""}` });
}

let created = 0, skipped = 0;
const seen = new Set();
for (const row of plan) {
  const key = `${row.userId}|${row.file}`;
  if (seen.has(key)) { skipped++; continue; }
  seen.add(key);
  const exists = await prisma.document.findFirst({ where: { userId: row.userId, file: row.file } });
  if (exists) { skipped++; continue; }
  console.log(`  · ${row.who.trim()} — ${row.title}`);
  if (APPLY) {
    await prisma.document.create({
      data: { userId: row.userId, leadId: row.leadId, kind: row.kind, title: row.title, file: row.file, sentAt: row.sentAt, uploadedBy: "перенос" },
    });
  }
  created++;
}

console.log(`\n${APPLY ? "Перенесено" : "К переносу"}: ${created}, уже в архиве: ${skipped}`);
if (!APPLY) console.log("Пробный прогон — запустите с --apply, чтобы записать.");
process.exit(0);
