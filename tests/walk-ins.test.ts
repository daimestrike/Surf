import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { AsyncLocalStorage } from "node:async_hooks";
import * as XLSX from "xlsx";
import type { PrismaClient } from "@prisma/client";
import type { NextRequest } from "next/server";

/**
 * Пришли без записи — поимённо, запись сверх лимита и «кто на что ходит».
 * Своя временная база, как в section-access.test.ts
 */
let directory = "";
let db: PrismaClient;
let RequestType: typeof NextRequest;
let invoke: <T>(request: NextRequest, handler: (request: NextRequest) => Promise<T>) => Promise<T>;
let token: string;
const saved = { ...process.env };
let eventId = "", catId = "";
const users: Record<string, string> = {};

test.before(async () => {
  directory = await mkdtemp(path.join(await realpath(tmpdir()), "surf-walkins-test-"));
  await writeFile(path.join(directory, "test.db"), "");
  process.env.DATABASE_URL = `file:${directory}/test.db`;
  process.env.JWT_SECRET = "walk-ins-test-secret";
  await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: process.env });
  ({ prisma: db } = await import("../src/lib/prisma"));
  await db.admin.create({ data: { id: "staff", email: "staff@test.invalid", name: "Ангелина", password: "test", sectionAccess: JSON.stringify(["events"]) } });
  Object.assign(globalThis, { AsyncLocalStorage });
  ({ NextRequest: RequestType } = await import("next/server"));
  const { createRequestStoreForAPI } = await import("next/dist/server/async-storage/request-store.js");
  const { createWorkStore } = await import("next/dist/server/async-storage/work-store.js");
  const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external.js");
  const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external.js");
  invoke = (req, handler) => {
    const store = createRequestStoreForAPI(req, { pathname: req.nextUrl.pathname, search: req.nextUrl.search }, { tags: [], expirationsByCacheKind: new Map() }, undefined, undefined);
    const work = createWorkStore({ page: `${req.nextUrl.pathname}/route`, buildId: "test", deploymentId: "test", previouslyRevalidatedTags: [], renderOpts: { supportsDynamicResponse: true, cacheComponents: false, waitUntil: undefined, onClose: () => {}, onAfterTaskError: undefined, experimental: { isRoutePPREnabled: false, authInterrupts: false } } });
    return workAsyncStorage.run(work, () => workUnitAsyncStorage.run(store, () => handler(req)));
  };
  const auth = await import("../src/lib/auth");
  token = await auth.signToken({ id: "staff", email: "staff@test.invalid", role: "assistant" });

  catId = (await db.eventCategory.create({ data: { name: "Бизнес-завтрак" } })).id;
  for (const [key, firstName, lastName] of [["ivan", "Иван", "Петров"], ["anna", "Анна", "Смирнова"], ["petr", "Пётр", "Сидоров"], ["olga", "Ольга", "Новикова"]]) {
    users[key] = (await db.user.create({ data: { firstName, lastName, status: "active" } })).id;
  }
  // Завтрак на 2 места: оба заняты
  const ev = await db.event.create({ data: { title: "Завтрак", description: "", date: new Date(Date.now() - 3 * 3600_000), categoryId: catId, maxParticipants: 2 } });
  eventId = ev.id;
  await db.eventRegistration.create({ data: { eventId, userId: users.ivan, status: "paid" } });
  await db.eventRegistration.create({ data: { eventId, userId: users.anna, status: "paid" } });
});

test.after(async () => {
  await db?.$disconnect();
  if (directory) await rm(directory, { recursive: true, force: true });
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
  Object.assign(process.env, saved);
});

const call = async (url: string, body: unknown, handler: (r: NextRequest) => Promise<Response>, method = "POST") => {
  const req = new RequestType(`http://panel.test${url}`, { method, headers: { Cookie: `admin_token=${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const res = await invoke(req, handler);
  return { status: res.status, data: await res.json() };
};

test("мест нет: без согласия — отказ с кодом seats, со «сверх лимита» — записывает", async () => {
  const regs = await import("../src/app/api/registrations/route");
  const no = await call("/api/registrations", { eventId, userIds: [users.petr], notify: false }, regs.POST);
  assert.equal(no.status, 409);
  assert.equal(no.data.code, "seats");
  const yes = await call("/api/registrations", { eventId, userIds: [users.petr], notify: false, overLimit: true }, regs.POST);
  assert.equal(yes.status, 200);
  assert.deepEqual(yes.data.added, ["Пётр Сидоров"]);
  assert.equal(await db.eventRegistration.count({ where: { eventId, status: "paid" } }), 3, "записанные остаются, никого не вычёркиваем");

  const guests = await import("../src/app/api/events/[id]/guests/route");
  const g = await call(`/api/events/${eventId}/guests`, { firstName: "Вася", status: "paid" }, r => guests.POST(r, { params: Promise.resolve({ id: eventId }) }));
  assert.equal(g.status, 409);
  const g2 = await call(`/api/events/${eventId}/guests`, { firstName: "Вася", status: "paid", overLimit: true }, r => guests.POST(r, { params: Promise.resolve({ id: eventId }) }));
  assert.equal(g2.status, 200);
});

test("пришли без записи: поимённо, сразу «был», мест не занимают; записывавшийся просто отмечается", async () => {
  const regs = await import("../src/app/api/registrations/route");
  const r = await call("/api/registrations", { eventId, userIds: [users.olga, users.ivan], walkIn: true }, regs.POST);
  assert.equal(r.status, 200, "лимит не мешает");
  assert.deepEqual(r.data.added, ["Ольга Новикова"]);
  assert.match(r.data.updated[0], /Иван Петров — записывался/);
  assert.equal(r.data.notified, 0, "уведомлений «вы записаны» нет");
  const olga = await db.eventRegistration.findFirstOrThrow({ where: { eventId, userId: users.olga } });
  assert.deepEqual([olga.walkIn, olga.attended, olga.status], [true, true, "paid"]);
  const ivan = await db.eventRegistration.findFirstOrThrow({ where: { eventId, userId: users.ivan } });
  assert.deepEqual([ivan.walkIn, ivan.attended], [false, true]);

  const guests = await import("../src/app/api/events/[id]/guests/route");
  const g = await call(`/api/events/${eventId}/guests`, { firstName: "Гость", lastName: "Без записи", phone: "+7 900 111-22-33", walkIn: true }, req => guests.POST(req, { params: Promise.resolve({ id: eventId }) }));
  assert.equal(g.status, 200);
  assert.deepEqual([g.data.walkIn, g.data.attended], [true, true]);

  const { countTakenSeats } = await import("../src/lib/seats");
  assert.equal(await countTakenSeats(eventId), 4, "Иван, Анна, Пётр и Вася; пришедшие без записи — нет");

  await db.eventRegistration.updateMany({ where: { eventId, userId: users.anna }, data: { attended: false } });
  await db.event.update({ where: { id: eventId }, data: { walkIns: 2 } });
});

test("отчёты: явка — среди записавшихся, без записи — отдельной строкой", async () => {
  const { loadEventAnalytics } = await import("../src/lib/analytics/events");
  const { periodFromParams } = await import("../src/lib/analytics-period");
  const period = periodFromParams(new URLSearchParams("months=1"));
  assert.ok(!("error" in period));
  const a = await loadEventAnalytics(period);
  const row = a.rows.find(x => x.id === eventId)!;
  assert.equal(row.registered, 3);
  assert.equal(row.came, 1, "из записавшихся пришёл Иван");
  assert.equal(row.walkIns, 4, "Ольга, гость и двое без имени");
  assert.equal(a.walkIns, 4);

  const { buildAttendanceReport } = await import("../src/lib/attendance-report");
  const ev = await db.event.findUniqueOrThrow({ where: { id: eventId }, include: { category: true, registrations: true, guests: true } });
  const report = buildAttendanceReport([ev], { start: new Date(Date.now() - 86_400_000), end: new Date(Date.now() + 86_400_000), from: "", to: "" });
  const rr = report.rows[0];
  assert.equal(rr.residentsRegistered, 3);
  assert.equal(rr.walkIns, 4);
  assert.equal(rr.residentsWalkIn, 1);
  assert.equal(report.residentVisits, 2, "Иван по записи и Ольга без записи");
  assert.equal(report.conversion, 25, "пришёл 1 из 4 записавшихся (3 резидента и гость Вася)");
});

test("кто на что ходит: типы, без записи, неявки; Excel из двух листов без телефонов", async () => {
  const { eventKind } = await import("../src/lib/analytics/event-kinds");
  assert.equal(eventKind("Бизнес-экскурсия"), "business");
  assert.equal(eventKind("спорт"), "sport");
  assert.equal(eventKind("Вчечеринка"), "leisure");
  assert.equal(eventKind("майстермайн"), "business");
  assert.equal(eventKind("Хартманн Оскар"), "other");

  const cat2 = await db.eventCategory.create({ data: { name: "Вечеринка" } });
  const party = await db.event.create({ data: { title: "Вечеринка", description: "", date: new Date(Date.now() - 2 * 86_400_000), categoryId: cat2.id } });
  await db.eventRegistration.create({ data: { eventId: party.id, userId: users.olga, status: "paid", attended: true } });

  const { loadPeopleEvents, peopleEventsWorkbook } = await import("../src/lib/analytics/people-events");
  const r = await loadPeopleEvents({ since: new Date(Date.now() - 30 * 86_400_000), until: new Date() });
  const olga = r.people.find(p => p.userId === users.olga)!;
  assert.equal(olga.came, 2);
  assert.equal(olga.walkIns, 1);
  assert.deepEqual(olga.byKind, { business: 1, sport: 0, leisure: 1, other: 0 });
  const anna = r.people.find(p => p.userId === users.anna)!;
  assert.equal(anna.noShows, 1);
  const guest = r.people.find(p => p.guest && p.name.startsWith("Гость"))!;
  assert.equal(guest.walkIns, 1);
  assert.equal(r.anonymousWalkIns, 2);

  const wb = XLSX.read(peopleEventsWorkbook(r), { type: "array" });
  assert.deepEqual(wb.SheetNames, ["По людям", "Все посещения"]);
  const text = JSON.stringify(XLSX.utils.sheet_to_json(wb.Sheets["Все посещения"], { header: 1 }));
  assert.match(text, /без записи/);
  assert.doesNotMatch(text, /900/, "телефонов в файле нет");

  // Через API: один резидент и файл
  const route = await import("../src/app/api/events/people/route");
  const req = new RequestType(`http://panel.test/api/events/people?all=1&userId=${users.olga}`, { headers: { Cookie: `admin_token=${token}` } });
  const one = await (await invoke(req, route.GET)).json();
  assert.equal(one.people.length, 1);
  assert.equal(one.people[0].visits.length, 2);
  const fileReq = new RequestType("http://panel.test/api/events/people?months=3&format=xlsx", { headers: { Cookie: `admin_token=${token}` } });
  const file = await invoke(fileReq, route.GET);
  assert.match(file.headers.get("Content-Type") ?? "", /spreadsheetml/);
});
