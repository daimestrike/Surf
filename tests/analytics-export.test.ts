import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../src/lib/prisma";
import { periodFromParams } from "../src/lib/analytics-period";
import { buildTables, toCsv, rotateExportToken, checkExportToken } from "../src/lib/analytics-export";
import { GET as sheetsGET } from "../src/app/api/analytics/sheets/route";

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-anexport-test[^/]*\.db$/);

test.after(() => prisma.$disconnect());

const now = new Date("2026-11-15T12:00:00Z");
const sp = (q: string) => new URLSearchParams(q);

test("период: последние N месяцев и свои даты по Москве", () => {
  const six = periodFromParams(sp("months=6"), now);
  assert.ok(!("error" in six));
  assert.deepEqual(six.months, ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
  assert.equal(six.from, "2026-06-01");
  assert.equal(six.to, "2026-11-30");
  assert.equal(six.since.toISOString(), "2026-05-31T21:00:00.000Z");

  const r = periodFromParams(sp("from=2025-12-20&to=2026-02-03"), now);
  assert.ok(!("error" in r));
  assert.deepEqual(r.months, ["2025-12", "2026-01", "2026-02"]);
  assert.equal(r.until.toISOString(), "2026-02-03T21:00:00.000Z"); // конец 3 февраля по МСК
  assert.equal(r.custom, true);

  const ytd = periodFromParams(sp("from=2026-01-01&to=today"), now);
  assert.ok(!("error" in ytd) && ytd.to === "2026-11-15");

  assert.ok("error" in periodFromParams(sp("from=2026-03-01&to=2026-02-01"), now));
  assert.ok("error" in periodFromParams(sp("from=2020-01-01&to=2026-01-01"), now));
  assert.ok("error" in periodFromParams(sp("from=2026-01-01"), now));
});

test("CSV: запятые, кавычки и переносы экранируются", () => {
  const csv = toCsv({ key: "summary", title: "x", header: ["А", "Б"], rows: [["Ужин, бизнес", 'Сказал "да"'], ["строка\nдве", null]] });
  assert.equal(csv, 'А,Б\r\n"Ужин, бизнес","Сказал ""да"""\r\n"строка\nдве",\r\n');
});

test("таблицы считаются за выбранный период", async () => {
  const cat = await prisma.eventCategory.create({ data: { name: "Ужин" } });
  const u = await prisma.user.create({ data: { firstName: "Анна", lastName: "Ким", telegramId: "1", paidUntil: new Date("2027-01-31T20:59:59Z") } });
  const inside = await prisma.event.create({ data: { categoryId: cat.id, title: "Ноябрьский ужин", description: "", date: new Date("2026-11-05T15:00:00Z"), isFree: true } });
  await prisma.event.create({ data: { categoryId: cat.id, title: "Октябрьский ужин", description: "", date: new Date("2026-10-05T15:00:00Z"), isFree: true } });
  await prisma.eventRegistration.create({ data: { userId: u.id, eventId: inside.id, status: "paid", attended: true } });

  const p = periodFromParams(sp("from=2026-11-01&to=2026-11-30"), now);
  assert.ok(!("error" in p));
  const tables = await buildTables(p, undefined, now);
  assert.deepEqual(tables.map(t => t.key), ["summary", "months", "events", "residents", "funnel", "revenue"]);

  const events = tables.find(t => t.key === "events")!;
  assert.deepEqual(events.rows.map(r => r[1]), ["Ноябрьский ужин"]);
  const residents = tables.find(t => t.key === "residents")!;
  const anna = residents.rows.find(r => r[0] === "Анна Ким")!;
  assert.equal(anna[8], 1); // записей за период
  assert.equal(anna[10], "2026-11-05"); // последний визит
  assert.equal(tables.find(t => t.key === "months")!.rows.length, 1);
});

test("ссылка для Google Таблиц: без верного секрета — отказ, новая отзывает старую", async () => {
  const call = (q: string) => sheetsGET(new NextRequest(`http://localhost/api/analytics/sheets?${q}`));

  assert.equal((await call("token=&dataset=summary")).status, 403); // выгрузка выключена
  const first = await rotateExportToken(true);
  assert.ok(first.length >= 30);

  const ok = await call(`token=${first}&dataset=summary&months=3`);
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get("content-type") ?? "", /text\/csv/);
  assert.match(await ok.text(), /^Показатель,Значение\r\n/);

  assert.equal((await call(`token=${first}x&dataset=summary`)).status, 403);
  assert.equal((await call(`token=${first}&dataset=passwords`)).status, 400);

  const second = await rotateExportToken(true);
  assert.equal(await checkExportToken(first), false);
  assert.equal(await checkExportToken(second), true);
  await rotateExportToken(false);
  assert.equal(await checkExportToken(second), false);
});
