/**
 * Перенос 2025 и 2026 годов — предпросмотр в Excel из командной строки.
 *
 * Основная работа — в панели: «Аналитика → Перенос 2025–2026». Там тот же
 * предпросмотр с отметками и кнопка «Перенести». Скрипт нужен, чтобы
 * посмотреть разбор таблицы до того, как класть её на сервер.
 *
 *   DATABASE_URL=file:<копия базы> npx tsx scripts/archive-2025.ts preview "<Календарь.xlsx>" <предпросмотр.xlsx> [2025|2026]
 *
 * На сервере таблица лежит в data/archive-2025/source.xlsx.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { prisma } from "../src/lib/prisma";
import { buildArchivePreview, previewWorkbook } from "../src/lib/archive-2025-review";
import { isArchiveYear } from "../src/lib/archive-2025";

async function preview(workbook: string, out: string, year: string | undefined) {
  const p = await buildArchivePreview(isArchiveYear(year) ? (Number(year) as 2025 | 2026) : 2025, readFileSync(workbook));
  writeFileSync(out, previewWorkbook(p));
  const yes = p.events.filter(e => e.include);
  const people = p.people.filter(x => x.include && yes.some(e => e.key === x.eventKey));
  console.log(`Мероприятий в таблице: ${p.events.length}, перенесётся ${yes.length} (к заведённым в панели — ${yes.filter(e => e.linkId).length}).`);
  console.log(`Людей: ${people.length} — резидентами ${people.filter(x => x.as === "resident").length}, гостями ${people.filter(x => x.as === "guest").length}.`);
}

const [cmd, a, b, y] = process.argv.slice(2);
(async () => {
  if (cmd === "preview" && a && b) await preview(a, b, y);
  else { console.error('npx tsx scripts/archive-2025.ts preview "<Календарь.xlsx>" <предпросмотр.xlsx>'); process.exitCode = 1; }
})().finally(() => prisma.$disconnect());
