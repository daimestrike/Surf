import test from "node:test";
import assert from "node:assert/strict";
import { calculateEngagement, rate, type AnalyticsUser, type AnalyticsLead, type Activity } from "../src/lib/analytics/engagement";

const from = new Date("2026-10-01T00:00:00+03:00");
const to = new Date("2026-11-02T12:00:00+03:00");
const date = (v: string) => new Date(v);
const at = date("2026-10-10T10:00:00Z");
const user = (id: string, extra: Partial<AnalyticsUser> = {}): AnalyticsUser => ({ id, telegramId: `tg-${id}`, phoneDigits: null, isStaff: false, isDuplicate: false, stage: "active", status: "active", paidUntil: null, createdAt: date("2026-01-01T00:00:00Z"), ...extra });
const lead = (id: string, extra: Partial<AnalyticsLead> = {}): AnalyticsLead => ({ id, userId: null, telegramId: `tg-${id}`, phoneDigits: null, createdAt: at, status: "new", ...extra });
const base = () => ({ users: [] as AnalyticsUser[], leads: [] as AnalyticsLead[], guests: [] as Array<{ id: string; phoneDigits: string | null; createdAt: Date }>, activities: [] as Activity[], payments: [] as Array<{ userId?: string; leadId?: string; at: Date }>, from, to, monthKeys: ["2026-10", "2026-11"] });

test("нет базы — прочерк; нет действий при известной базе — именно 0%", () => {
  assert.equal(rate(0, 0).percent, null);
  assert.equal(calculateEngagement(base()).segments[0].engagement.percent, null);
  const r = calculateEngagement({ ...base(), users: [user("a")] });
  assert.deepEqual(r.segments[0].engagement, { numerator: 0, denominator: 1, percent: 0 });
});

test("карточка, заявки разных ботов, контакты чатов и гость с нормализованным телефоном — один человек", () => {
  const r = calculateEngagement({ ...base(), users: [user("a", { phoneDigits: "79001234567" })], leads: [lead("l1", { userId: "a", telegramId: "tg-a" }), lead("l2", { telegramId: "tg-a" })], guests: [{ id: "g", phoneDigits: "8 (900) 123-45-67", createdAt: at }], contacts: [{ userId: "a", telegramId: "tg-a", seenAt: at }], activities: [{ kind: "message", userId: "a", at, ref: "m" }, { kind: "eventAttendance", guestId: "g", at, ref: "r" }] });
  assert.equal(r.segments[0].total, 1);
  assert.equal(r.segments[0].engaged, 1);
  assert.equal(r.segments[0].attended, 1);
  assert.equal(r.conversion.leadsToMembership.denominator, 1);
});

test("гостей без идентификаторов и с неоднозначным телефоном не выдаём за уникальных людей", () => {
  const r = calculateEngagement({ ...base(), users: [user("a", { phoneDigits: "79001234567" }), user("b", { phoneDigits: "79001234567" })], guests: [{ id: "x", phoneDigits: null, createdAt: at }, { id: "y", phoneDigits: "79001234567", createdAt: at }], activities: [{ kind: "eventAttendance", guestId: "x", at, ref: "x" }, { kind: "eventAttendance", guestId: "y", at, ref: "y" }] });
  assert.equal(r.segments[0].total, 2);
  assert.equal(r.segments[0].engaged, 0);
  assert.equal(r.quality.unidentifiedGuests, 2);
  assert.equal(r.quality.ambiguousGuests, 1);
});

test("сотрудники, дубли и связанные с ними лиды не попадают в людей или действия", () => {
  const r = calculateEngagement({ ...base(), users: [user("a", { isStaff: true }), user("b", { isDuplicate: true })], leads: [lead("l", { userId: "a" })], activities: [{ kind: "message", userId: "a", telegramId: "unknown", at, ref: "m" }, { kind: "survey", userId: "b", at, ref: "s" }] });
  assert.equal(r.segments[0].total, 0);
  assert.equal(r.quality.excludedStaff, 1);
  assert.equal(r.quality.excludedDuplicates, 1);
});

test("оплаченный срок действует до конца дня по МСК; заблокированный оплаченный аккаунт остаётся резидентом", () => {
  const r = calculateEngagement({ ...base(), users: [user("paid", { status: "blocked", paidUntil: date("2026-11-02T00:00:00+03:00") }), user("expired", { paidUntil: date("2026-11-01T00:00:00+03:00") }), user("left", { stage: "left", paidUntil: date("2026-12-01T00:00:00Z") })] });
  assert.equal(r.segments[1].total, 1);
  assert.equal(r.segments[2].total, 2);
  assert.equal(r.nonresidentGroups.find(g => g.key === "expired")!.total, 1);
  assert.equal(r.nonresidentGroups.find(g => g.key === "former")!.total, 1);
});

test("границы периода, дедупликация действий и повторная активность по разным московским дням", () => {
  const actions: Activity[] = [
    { kind: "message", userId: "a", at: from, ref: "m1" },
    { kind: "message", userId: "a", at: from, ref: "m1" },
    { kind: "survey", userId: "a", at: date("2026-09-30T22:00:00Z"), ref: "s1" },
    { kind: "survey", userId: "a", at: date("2026-10-01T21:01:00Z"), ref: "s2" },
    { kind: "message", userId: "a", at: new Date(+from - 1), ref: "before" },
    { kind: "message", userId: "a", at: new Date(+to + 1), ref: "future" },
  ];
  const r = calculateEngagement({ ...base(), users: [user("a")], activities: actions });
  assert.equal(r.byAction.find(a => a.key === "message")!.actions, 1);
  assert.equal(r.byAction.find(a => a.key === "survey")!.actions, 2);
  assert.equal(r.segments[0].repeat.numerator, 1);
});

test("в конверсии оплата строго после действия; ранее платившие и неизвестная история исключены", () => {
  const r = calculateEngagement({ ...base(), users: [user("new"), user("old"), user("unknown", { paidUntil: date("2026-12-01T00:00:00Z") }), user("never")], activities: ["new", "old", "unknown", "never"].map(id => ({ kind: "message", userId: id, at, ref: id })), payments: [{ userId: "old", at: date("2026-01-02T00:00:00Z") }, { userId: "new", at: date("2026-10-11T10:00:00Z") }] });
  assert.deepEqual(r.conversion.engagedToMembership, { numerator: 1, denominator: 2, percent: 50 });
  assert.equal(r.conversion.alreadyPaid, 1);
  assert.equal(r.conversion.unknownHistory, 1);
  assert.equal(r.conversion.avgDaysToMembership, 1);
});

test("старую заявку, оплатившую сейчас, не включаем в новую когорту; paid без даты не создаёт оплату", () => {
  const r = calculateEngagement({ ...base(), leads: [lead("old", { createdAt: date("2026-09-01T00:00:00Z") }), lead("new"), lead("missing", { status: "paid" })], payments: [{ leadId: "old", at }, { leadId: "new", at: date("2026-10-11T00:00:00Z") }] });
  assert.deepEqual(r.conversion.leadsToMembership, { numerator: 1, denominator: 2, percent: 50 });
  assert.equal(r.conversion.leadPaymentsWithoutDate, 1);
});

test("уникальные люди по месяцам не суммируются; итоги сегментов сходятся", () => {
  const r = calculateEngagement({ ...base(), users: [user("a"), user("b", { paidUntil: date("2026-12-01T00:00:00Z") })], activities: [{ kind: "message", userId: "a", at, ref: "oct" }, { kind: "message", userId: "a", at: to, ref: "nov" }, { kind: "coffee", userId: "b", at, ref: "c" }] });
  assert.equal(r.segments[0].engaged, 2);
  assert.equal(r.byMonth.reduce((n, m) => n + m.all, 0), 3);
  assert.equal(r.segments[1].engaged + r.segments[2].engaged, r.segments[0].engaged);
  assert.equal(r.nonresidentGroups.reduce((n, g) => n + g.total, 0), r.segments[2].total);
});

test("источники: исходящие сообщения и запись без отметки не становятся посещениями; архивная история учитывается", async () => {
  const { mkdtemp, realpath, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const directory = await mkdtemp(path.join(await realpath(tmpdir()), "surf-analytics-test-"));
  const previousUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = `file:${directory}/test.db`;
  await writeFile(path.join(directory, "test.db"), "");
  const { prisma: db } = await import("../src/lib/prisma");
  try {
    await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: process.env });
    await db.user.create({ data: { id: "a", firstName: "A", telegramId: "123", createdAt: date("2026-01-01T00:00:00Z") } });
    const category = await db.eventCategory.create({ data: { name: "Test" } });
    const event = await db.event.create({ data: { title: "Archived event", description: "Test", categoryId: category.id, date: at, isActive: false } });
    await db.eventRegistration.create({ data: { userId: "a", eventId: event.id, status: "paid", attended: null, createdAt: at } });
    const dialog = await db.dialog.create({ data: { userId: "a" } });
    await db.dialogMessage.create({ data: { dialogId: dialog.id, fromBot: true, text: "outgoing", createdAt: at } });
    await db.dialogMessage.create({ data: { dialogId: dialog.id, fromAdmin: true, text: "staff", createdAt: at } });
    const { loadEngagement } = await import("../src/lib/analytics/load-engagement");
    const r = await loadEngagement(from, to, ["2026-10", "2026-11"]);
    assert.equal(r.segments[0].engaged, 1);
    assert.equal(r.byAction.find(a => a.key === "message")!.people, 0);
    assert.equal(r.byAction.find(a => a.key === "eventRegistration")!.people, 1);
    assert.equal(r.byAction.find(a => a.key === "eventAttendance")!.people, 0);
    assert.equal(r.quality.unmarked, 1);
    await db.eventRegistration.update({ where: { userId_eventId: { userId: "a", eventId: event.id } }, data: { attended: true } });
    await db.dialogMessage.create({ data: { dialogId: dialog.id, text: "incoming", createdAt: at } });
    const updated = await loadEngagement(from, to, ["2026-10", "2026-11"]);
    assert.equal(updated.segments[0].attended, 1);
    assert.equal(updated.byAction.find(a => a.key === "message")!.people, 1);
    assert.equal(updated.quality.unmarked, 0);
    // API не подменяет дату оплаты updatedAt и не включает будущие события в выручку.
    const now = new Date();
    await db.admin.create({ data: { id: "analytics-admin", email: "analytics@test.invalid", name: "Analytics", password: "test", role: "super_admin" } });
    await db.lead.create({ data: { id: "paid-undated", botId: "test", telegramId: "456", firstName: "Paid", status: "paid", createdAt: new Date(+now - 5 * 86400000), updatedAt: new Date(+now - 86400000) } });
    const futureEvent = await db.event.create({ data: { title: "Future", description: "Test", categoryId: category.id, date: new Date(+now + 3 * 86400000), price: 1000 } });
    await db.eventRegistration.create({ data: { userId: "a", eventId: futureEvent.id, status: "paid" } });
    const { AsyncLocalStorage } = await import("node:async_hooks");
    Object.assign(globalThis, { AsyncLocalStorage });
    const { NextRequest } = await import("next/server");
    const { createRequestStoreForAPI } = await import("next/dist/server/async-storage/request-store.js");
    const { createWorkStore } = await import("next/dist/server/async-storage/work-store.js");
    const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external.js");
    const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external.js");
    const { signToken } = await import("../src/lib/auth");
    const token = await signToken({ id: "analytics-admin", email: "analytics@test.invalid", role: "super_admin" });
    const req = new NextRequest("http://panel.test/api/analytics?months=6", { headers: { Cookie: `admin_token=${token}` } });
    const invoke = async (handler: () => Promise<Response>) => {
      const store = createRequestStoreForAPI(req, { pathname: req.nextUrl.pathname, search: req.nextUrl.search }, { tags: [], expirationsByCacheKind: new Map() }, undefined, undefined);
      const work = createWorkStore({ page: "/api/analytics/route", buildId: "test", deploymentId: "test", previouslyRevalidatedTags: [], renderOpts: { supportsDynamicResponse: true, cacheComponents: false, waitUntil: undefined, onClose: () => {}, onAfterTaskError: undefined, experimental: { isRoutePPREnabled: false, authInterrupts: false } } });
      return workAsyncStorage.run(work, () => workUnitAsyncStorage.run(store, handler));
    };
    const analytics = await import("../src/app/api/analytics/route");
    const result = await invoke(() => analytics.GET(req));
    assert.equal(result.status, 200);
    const body = await result.json();
    assert.equal(body.funnel.avgDaysToPaid, null);
    assert.equal(body.funnel.undatedPayments, 1);
    assert.equal(body.events.upcoming, 1);
    const revenue = await import("../src/app/api/analytics/revenue/route");
    const ledger = await invoke(() => revenue.GET(req));
    const revenueBody = await ledger.json();
    assert.equal(revenueBody.total, body.money.total);
    assert.equal(revenueBody.entries.some((entry: { title: string }) => entry.title === "Future"), false);

  } finally {
    await db.$disconnect();
    await rm(directory, { recursive: true, force: true });
    if (previousUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previousUrl;
  }
});
