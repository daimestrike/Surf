import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync, readdirSync } from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";
import { prisma } from "../src/lib/prisma";

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-archive-apply-test[^/]*\.db$/);

/** Мини-таблица в формате «Записи QC»: дата числом Excel, название, списки с 46-й строки */
function workbook(): Buffer {
  const rows: (string | number)[][] = Array.from({ length: 50 }, () => ["", "", ""]);
  rows[0] = ["___", 45813, 45880];          // 2025-06-05, 2025-08-11
  rows[1] = ["", "Мафия", "ДР КВАНТУМ"];
  rows[45] = ["", "Иван Петров", "Иван Петров"];
  rows[46] = ["", "Ольга Новикова", "Мария?"];
  rows[47] = ["", "Сын Петрова", ""];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Записи QC");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

test.after(async () => {
  const { archiveSourcePath } = await import("../src/lib/archive-2025-review");
  rmSync(path.dirname(archiveSourcePath()), { recursive: true, force: true });
  await prisma.$disconnect();
});

test("перенос: мероприятия и люди появляются, повтор без дублей, откат убирает всё; явка их не учитывает", async () => {
  const { archiveSourcePath, buildArchivePreview, applyArchive, rollbackArchive, saveArchiveEdit } = await import("../src/lib/archive-2025-review");
  const { eventAnalytics, EVENT_ANALYTICS_SELECT } = await import("../src/lib/analytics/events");
  writeFileSync(archiveSourcePath(), workbook());

  const ivan = await prisma.user.create({ data: { firstName: "Иван", lastName: "Петров", status: "active" } });
  const cat = await prisma.eventCategory.create({ data: { name: "Вечеринка" } });
  // Заведённое раньше мероприятие с фото — ДР клуба 10.08: люди добавятся к нему
  const party = await prisma.event.create({ data: { title: "День рождения клуба", description: "", categoryId: cat.id, date: new Date("2025-08-10T19:00:00+03:00"), price: 3000 } });
  // Мероприятие с настоящими отметками: в явку идёт оно одно
  const real = await prisma.event.create({ data: { title: "Завтрак", description: "", categoryId: cat.id, date: new Date("2025-09-01T10:00:00+03:00") } });
  await prisma.eventRegistration.create({ data: { userId: ivan.id, eventId: real.id, status: "paid", attended: false } });

  const p = await buildArchivePreview();
  assert.equal(p.events.length, 2);
  const mafia = p.events.find(e => e.title === "Мафия")!, dr = p.events.find(e => e.title === "ДР КВАНТУМ")!;
  assert.equal(dr.linkId, party.id, "ДР связан с заведённым в панели");
  assert.equal(mafia.residents, 1);
  assert.equal(mafia.guests, 2, "Ольга и сын Петрова — гостями");
  assert.equal(dr.skipped, 1, "«Мария?» не переносится");

  const log = await applyArchive("Ангелина");
  assert.deepEqual(log.counts, { events: 1, linked: 1, residents: 2, guests: 2 });
  const created = await prisma.event.findUniqueOrThrow({ where: { id: log.events[0] }, include: { registrations: true, guests: true } });
  assert.equal(created.showInBot, false, "в боте не показывается");
  assert.equal(created.archiveKey, mafia.key);
  assert.equal(created.date.toISOString(), "2025-06-05T16:00:00.000Z", "19:00 МСК по умолчанию");
  assert.equal(created.registrations[0].attended, true);
  assert.equal(created.registrations[0].paidAmount, 0, "денег не переносим");
  assert.equal(created.registrations[0].createdAt.toISOString(), created.date.toISOString());
  assert.ok(created.guests.every(g => g.paidAmount === 0 && g.attended === true));
  assert.ok(readdirSync(path.dirname(archiveSourcePath())).some(f => f.startsWith("before-apply-")), "копия базы перед переносом");

  // Аналитика: мероприятия и участники считаются, явка — только по настоящим отметкам, выручки нет
  const events = await prisma.event.findMany({ select: EVENT_ANALYTICS_SELECT });
  const a = eventAnalytics(events, new Date("2025-01-01T00:00:00+03:00"), new Date("2025-12-31T23:59:59+03:00"), []);
  assert.equal(a.count, 3);
  assert.equal(a.registrations, 5);
  assert.equal(a.attendance, 0, "явка — по одному «не пришёл», архив не завышает");
  assert.equal(a.markedShare, 100);
  assert.equal(a.revenue, 0);

  // Правка после переноса и повторный перенос — без дублей
  await saveArchiveEdit("person", p.people.find(x => x.name === "Ольга Новикова")!.key, { include: false }, "Ангелина");
  assert.equal((await buildArchivePreview()).changedSinceApply, true);
  const again = await applyArchive("Ангелина");
  assert.deepEqual(again.counts, { events: 1, linked: 1, residents: 2, guests: 1 });
  assert.equal(await prisma.event.count({ where: { title: "Мафия" } }), 1);
  assert.equal(await prisma.eventGuest.count(), 1);
  assert.equal((await buildArchivePreview()).changedSinceApply, false);

  // Откат: созданное уходит, заведённое раньше остаётся без метки, настоящие записи — на месте
  await rollbackArchive();
  assert.equal(await prisma.event.count({ where: { title: "Мафия" } }), 0);
  assert.equal(await prisma.eventGuest.count(), 0);
  assert.equal(await prisma.eventRegistration.count(), 1);
  assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: party.id } })).archiveKey, null);
  assert.equal((await buildArchivePreview()).applied, null);
});
