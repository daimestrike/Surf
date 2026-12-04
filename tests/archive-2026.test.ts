import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";
import { prisma } from "../src/lib/prisma";
import { dateInTitle, dateRow, parseArchiveWorkbook } from "../src/lib/archive-2025";

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-archive2026-test[^/]*\.db$/);

/**
 * Мини-таблица: «Записи QB» с колонкой 2025 года и блоками 2026-го по месяцам,
 * плюс «Посещения» с галочками у резидентов
 */
function workbook(): Buffer {
  const qb: (string | number)[][] = Array.from({ length: 8 }, () => Array(12).fill(""));
  const head = ["2025 год", "2 АВГ САНТОРИНИ", "ЯНВАРЬ", "Экскурсия\n23.01", "Шлюпка", "ФЕВРАЛЬ", "Ужин", "Падел", "Бизнес-экскурсия ДОГМА\nQB и QW", "Падел", "СЕНТЯБРЬ", "Баня"];
  const when = ["", "", "", "", "отмена", "", "05.02 - 19:00", "06.02 - 8:00", "10.02 - 12:00", "13.02 - 8:00", "", "09.09 - 19:00"];
  qb[0] = head; qb[1] = when;
  const list: Record<number, string[]> = {
    1: ["Иван Петров"], 3: ["Иван Петров"], 4: ["Иван Петров"],
    6: ["Иван Петров", "Ольга Новикова"], 7: ["Иван Петров"], 8: ["Иван Петров?", "Пётр Сидоров", "Гость Вася"], 9: ["Пётр Сидоров"], 11: ["Иван Петров"],
  };
  for (const [c, names] of Object.entries(list)) names.forEach((n, i) => { qb[2 + i][Number(c)] = n; });
  // Санторини (2025) ведёт строку 1 как список — для 2025 года QB-списки начинаются со 2-й строки
  qb[1][1] = "Анна Смирнова";

  const visits: (string | boolean)[][] = [
    ["Резиденты"],
    ["76", "ФЕВРАЛЬ", "УЖИН С QUANTUM BLACK", "ПАДЕЛ С QUANTUM BLACK 🎾", "ЭКСКУРСИЯ В ДОГМУ", "ПАДЕЛ С QUANTUM BLACK 🎾", "Не заполнено"],
    ["Иван Петров", "", true, true, true, false, false],
    ["Пётр Сидоров", "", false, false, false, true, false],
    ["Анна Смирнова", "", true, false, false, false, false],
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(qb), "Записи QB");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(visits), "Посещения");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

test("даты 2026: вторая строка «Записей QB» и дата в конце названия", () => {
  assert.deepEqual(dateRow("10.02 - 12:00", 2026), { date: "2026-02-10", time: "12:00" });
  assert.deepEqual(dateRow("27.02 - 8:00", 2026), { date: "2026-02-27", time: "08:00" });
  assert.deepEqual(dateRow("25.06 - ?", 2026), { date: "2026-06-25", time: null });
  assert.deepEqual(dateRow("46049", 2026), { date: "2026-01-27", time: null });
  assert.equal(dateRow("отмена", 2026), null);
  assert.equal(dateRow("45813", 2026), null, "число Excel другого года — не дата 2026-го");
  assert.deepEqual(dateInTitle("Экскурсия 23.01", 2026), { date: "2026-01-23", rest: "Экскурсия" });
});

test("разбор 2026: блоки по месяцам, «Посещения» по названию и по соседним колонкам", () => {
  const { candidates, skipped } = parseArchiveWorkbook(workbook(), 2026);
  const by = (date: string | null, word: string) => candidates.find(c => c.date === date && c.titles.join(" ").toLowerCase().includes(word));
  assert.ok(!candidates.some(c => c.titles.some(t => /САНТОРИНИ/.test(t))), "колонки 2025 года в 2026-м не нужны");
  assert.ok(by("2026-01-23", "экскурсия"));
  assert.equal(by(null, "шлюпка")?.off, "в таблице: отмена");
  assert.equal(by("2026-02-05", "ужин")?.time, "19:00");
  // Одинаковые «Падел с Quantum Black» — по порядку колонок
  assert.ok(by("2026-02-06", "падел")!.people.some(p => p.attended && p.name === "Иван Петров"));
  assert.ok(by("2026-02-13", "падел")!.people.some(p => p.attended && p.name === "Пётр Сидоров"));
  assert.ok(by("2026-02-10", "догм")!.sources.includes("Посещения"));
  assert.ok(skipped.some(s => s.text === "Не заполнено"), "пустая колонка «Посещений» не берётся");
  assert.ok(!candidates.some(c => c.sources[0] === "Посещения" && !c.date), "все колонки «Посещений» приклеились");
});

test.after(async () => {
  const { archiveSourcePath } = await import("../src/lib/archive-2025-review");
  rmSync(path.dirname(archiveSourcePath()), { recursive: true, force: true });
  await prisma.$disconnect();
});

test("перенос 2026: галочка главнее списка, сентябрь не переносится, годы не мешают друг другу", async () => {
  const { archiveSourcePath, buildArchivePreview, applyArchive, rollbackArchive, saveArchiveEdit } = await import("../src/lib/archive-2025-review");
  writeFileSync(archiveSourcePath(), workbook());
  await prisma.user.create({ data: { firstName: "Иван", lastName: "Петров", status: "active" } });
  await prisma.user.create({ data: { firstName: "Пётр", lastName: "Сидоров", status: "active" } });
  await prisma.user.create({ data: { firstName: "Анна", lastName: "Смирнова", status: "active" } });

  const p = await buildArchivePreview(2026);
  assert.equal(p.year, 2026);
  assert.ok(p.events.every(e => e.key.startsWith("q2026:")));
  const ev = (word: string, date?: string) => p.events.find(e => e.title.toLowerCase().includes(word) && (!date || e.date === date))!;
  const people = (key: string) => p.people.filter(x => x.eventKey === key);

  const dinner = ev("ужин");
  assert.equal(dinner.residents, 2, "Иван из списка и Анна только из «Посещений»");
  assert.equal(dinner.guests, 1, "Ольги нет в базе — гостем");

  const dogma = ev("догм");
  const dp = people(dogma.key);
  assert.equal(dp.find(x => x.name === "Иван Петров")!.include, true, "«?» в списке, но в «Посещениях» отмечен — переносится");
  const petr = dp.find(x => x.name === "Пётр Сидоров")!;
  assert.equal(petr.include, false, "записан, но галочки нет — не пришёл");
  assert.match(petr.why, /не отмечен/);
  assert.equal(dp.find(x => x.name === "Гость Вася")!.include, true, "гостей «Посещения» не касаются");

  const sauna = ev("баня");
  assert.equal(sauna.include, false);
  assert.match(sauna.check, /ведут в панели/);
  assert.equal(ev("шлюпка").include, false);

  // Дата в отметке — только своего года
  await assert.rejects(saveArchiveEdit("event", sauna.key, { date: "2025-09-09" }, "Ангелина"), /2026/);

  // 2025 и 2026 — разные переносы
  const p25 = await buildArchivePreview(2025);
  assert.equal(p25.events.length, 1);
  const log25 = await applyArchive("Ангелина", 2025);
  const log26 = await applyArchive("Ангелина", 2026);
  assert.equal(log25.counts.events, 1);
  assert.equal(log26.counts.events, 5, "январь и четыре февральских; баня и шлюпка — нет");
  assert.equal((await buildArchivePreview(2025)).applied?.at, log25.at, "перенос 2026 не затёр журнал 2025");
  const created = await prisma.event.findFirstOrThrow({ where: { id: { in: log26.events }, title: { contains: "ДОГМ" } }, include: { registrations: true, guests: true } });
  assert.match(created.description, /2026 года/);
  assert.equal(created.registrations.length, 1);
  assert.match(created.guests[0].note ?? "", /из таблицы 2026/);

  await rollbackArchive(2026);
  assert.equal(await prisma.event.count({ where: { id: { in: log26.events } } }), 0);
  assert.equal(await prisma.event.count({ where: { id: { in: log25.events } } }), 1, "откат 2026 не трогает 2025");
  assert.equal((await buildArchivePreview(2026)).applied, null);
  assert.ok((await buildArchivePreview(2025)).applied);
});
