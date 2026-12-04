import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { AsyncLocalStorage } from "node:async_hooks";
import { sectionsFor, parseSectionAccess, DEFAULT_SECTIONS, SECTIONS, firstSectionHref } from "../src/lib/section-access";
import type { PrismaClient } from "@prisma/client";
import type { NextRequest } from "next/server";

let directory = "";
let db: PrismaClient;
let auth: typeof import("../src/lib/auth");
let RequestType: typeof NextRequest;
let invoke: <T>(request: NextRequest, handler: (request: NextRequest) => Promise<T>) => Promise<T>;
let assistantToken: string, rootToken: string;
const savedEnvironment = { ...process.env };

test.before(async () => {
  directory = await mkdtemp(path.join(await realpath(tmpdir()), "surf-section-test-"));
  await writeFile(path.join(directory, "test.db"), "");
  process.env.DATABASE_URL = `file:${directory}/test.db`;
  process.env.JWT_SECRET = "section-access-test-secret";
  await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: process.env });
  ({ prisma: db } = await import("../src/lib/prisma"));
  await db.admin.create({ data: { id: "root", email: "root@test.invalid", name: "Root", password: "test", role: "super_admin" } });
  await db.admin.create({ data: { id: "staff", email: "staff@test.invalid", name: "Staff", password: "test", sectionAccess: JSON.stringify(["events"]) } });
  Object.assign(globalThis, { AsyncLocalStorage });
  const { NextRequest } = await import("next/server");
  RequestType = NextRequest;
  const { createRequestStoreForAPI } = await import("next/dist/server/async-storage/request-store.js");
  const { createWorkStore } = await import("next/dist/server/async-storage/work-store.js");
  const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external.js");
  const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external.js");
  invoke = (req, handler) => {
    const store = createRequestStoreForAPI(req, { pathname: req.nextUrl.pathname, search: req.nextUrl.search }, { tags: [], expirationsByCacheKind: new Map() }, undefined, undefined);
    const work = createWorkStore({ page: `${req.nextUrl.pathname}/route`, buildId: "test", deploymentId: "test", previouslyRevalidatedTags: [], renderOpts: { supportsDynamicResponse: true, cacheComponents: false, waitUntil: undefined, onClose: () => {}, onAfterTaskError: undefined, experimental: { isRoutePPREnabled: false, authInterrupts: false } } });
    return workAsyncStorage.run(work, () => workUnitAsyncStorage.run(store, () => handler(req)));
  };
  auth = await import("../src/lib/auth");
  assistantToken = await auth.signToken({ id: "staff", email: "staff@test.invalid", role: "assistant" });
  rootToken = await auth.signToken({ id: "root", email: "root@test.invalid", role: "super_admin" });
});

test.after(async () => {
  await db?.$disconnect();
  if (directory) await rm(directory, { recursive: true, force: true });
  for (const key of Object.keys(process.env)) if (!(key in savedEnvironment)) delete process.env[key];
  Object.assign(process.env, savedEnvironment);
});

function request(url: string, token?: string, body?: unknown) {
  return new RequestType(`http://panel.test${url}`, { method: body === undefined ? "GET" : "PATCH", headers: { ...(token ? { Cookie: `admin_token=${token}` } : {}), "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

test("старые аккаунты сохраняют права; пустой список закрывает всё, супер-админ видит всё", () => {
  assert.deepEqual(sectionsFor({ role: "assistant" }), DEFAULT_SECTIONS);
  assert.ok(sectionsFor({ role: "assistant", canSeeAnalytics: true }).includes("analytics"));
  assert.deepEqual(sectionsFor({ role: "assistant", sectionAccess: "[]", canSeeAnalytics: true }), []);
  assert.equal(sectionsFor({ role: "super_admin", sectionAccess: "[]" }).length, SECTIONS.length);
  assert.equal(parseSectionAccess(["events", "admins"]), null);
  assert.deepEqual(sectionsFor({ role: "assistant", sectionAccess: "broken" }), []);
  assert.equal(firstSectionHref(["events"]), "/events");
  assert.equal(firstSectionHref([]), "/access");
});

test("одному аккаунту доступны мероприятия, другому мастермайнд; API и страницы соблюдают выбор", async () => {
  const events = await import("../src/app/api/events/route");
  const meetings = await import("../src/app/api/mastermind/route");
  const { SectionLayout } = await import("../src/components/admin/section-layout");
  let req = request("/api/events", assistantToken);
  assert.equal((await invoke(req, events.GET)).status, 200);
  req = request("/api/mastermind", assistantToken);
  assert.equal((await invoke(req, meetings.GET)).status, 403);
  assert.equal(await invoke(req, () => SectionLayout({ section: "events", children: "allowed" })), "allowed");
  assert.notEqual(await invoke(req, () => SectionLayout({ section: "mastermind", children: "secret" })), "secret");
  await db.admin.update({ where: { id: "staff" }, data: { sectionAccess: '["mastermind"]' } });
  assert.equal((await invoke(req, meetings.GET)).status, 200);
  assert.equal((await invoke(req, events.GET)).status, 403);
});

test("только супер-админ меняет список, а выданный и отозванный доступ действует с прежним токеном", async () => {
  const admins = await import("../src/app/api/admins/[id]/route");
  const events = await import("../src/app/api/events/route");
  const context = { params: Promise.resolve({ id: "staff" }) };
  let req = request("/api/admins/staff", assistantToken, { sections: ["events"] });
  assert.equal((await invoke(req, () => admins.PATCH(req, context))).status, 403);
  req = request("/api/admins/staff", rootToken, { sections: ["events", "not-a-section"] });
  assert.equal((await invoke(req, () => admins.PATCH(req, context))).status, 400);
  req = request("/api/admins/staff", rootToken, { sections: ["events", "analytics"] });
  assert.equal((await invoke(req, () => admins.PATCH(req, context))).status, 200);
  assert.equal((await db.admin.findUniqueOrThrow({ where: { id: "staff" } })).canSeeAnalytics, true);
  req = request("/api/events", assistantToken);
  assert.equal((await invoke(req, events.GET)).status, 200);
  const revoke = request("/api/admins/staff", rootToken, { sections: [] });
  assert.equal((await invoke(revoke, () => admins.PATCH(revoke, context))).status, 200);
  assert.equal((await invoke(req, events.GET)).status, 403);
  assert.equal((await invoke(request("/api/events"), events.GET)).status, 401);
});

test("доступ к мероприятиям позволяет выбрать участников без выдачи полного списка карточек", async () => {
  await db.admin.update({ where: { id: "staff" }, data: { sectionAccess: '["events"]' } });
  await db.user.create({ data: { firstName: "Resident", notes: "private-card" } });
  const picker = await import("../src/app/api/events/residents/route");
  const users = await import("../src/app/api/users/route");
  const req = request("/api/events/residents", assistantToken);
  const response = await invoke(req, picker.GET);
  assert.equal(response.status, 200);
  const list = await response.json();
  assert.equal(list[0].firstName, "Resident");
  assert.equal("notes" in list[0], false);
  assert.equal((await invoke(req, () => users.GET(req))).status, 403);
  const groups = await import("../src/app/api/events/announcement-groups/route");
  await db.telegramGroup.create({ data: { chatId: "-100123", title: "Анонсы" } });
  const groupResponse = await invoke(req, groups.GET);
  assert.equal(groupResponse.status, 200);
  assert.deepEqual(await groupResponse.json(), [{ chatId: "-100123", title: "Анонсы" }]);
  const eventAnalytics = await import("../src/app/api/events/analytics/route");
  const analytics = await import("../src/app/api/analytics/route");
  const report = await invoke(req, () => eventAnalytics.GET(req));
  assert.equal(report.status, 200);
  const reportData = await report.json();
  assert.equal("money" in reportData, false);
  assert.equal("funnel" in reportData, false);
  assert.deepEqual(reportData.people.byAction.map((a: { key: string }) => a.key), ["eventRegistration", "eventAttendance"]);
  // Свой период «с … по …», как в общей аналитике
  const ranged = request("/api/events/analytics?from=2025-01-01&to=2025-03-31", assistantToken);
  const rangedResponse = await invoke(ranged, () => eventAnalytics.GET(ranged));
  assert.equal(rangedResponse.status, 200);
  const rangedData = await rangedResponse.json();
  assert.deepEqual(rangedData.range, { from: "2025-01-01", to: "2025-03-31", custom: true });
  assert.deepEqual(rangedData.byMonth.map((m: { key: string }) => m.key), ["2025-01", "2025-02", "2025-03"]);
  const backwards = request("/api/events/analytics?from=2025-03-01&to=2025-01-01", assistantToken);
  assert.equal((await invoke(backwards, () => eventAnalytics.GET(backwards))).status, 400);
  assert.equal((await invoke(req, () => analytics.GET(req))).status, 403);

});

test("ИИ и поиск по задачам не дают обходить закрытые разделы", async () => {
  const { toolByName } = await import("../src/lib/assistant/agent");
  const { READ_TOOLS } = await import("../src/lib/assistant/tools-read");
  const who = { id: "staff", email: "staff@test.invalid", role: "assistant", name: "Staff", superAdmin: false, analytics: false, sections: ["tasks"] as const };
  const person = { ...who, sections: [...who.sections] };
  assert.ok(toolByName("get_event")!.deny?.(person));
  assert.ok(toolByName("create_event")!.deny?.(person));
  const search = READ_TOOLS.find(t => t.name === "search")!;
  const result = await search.run({ query: "Resident", kinds: ["resident", "event"] }, person) as Record<string, unknown>;
  assert.equal("residents" in result, false);
  assert.equal("events" in result, false);
});

test("смена роли и удаление аккаунта отзывают старую сессию", async () => {
  await db.admin.create({ data: { id: "temporary", email: "temporary@test.invalid", name: "Temp", role: "super_admin", password: "test" } });
  const token = await auth.signToken({ id: "temporary", email: "temporary@test.invalid", role: "super_admin" });
  const req = request("/api/auth/access", token);
  await db.admin.update({ where: { id: "temporary" }, data: { role: "assistant", sectionAccess: "[]" } });
  assert.equal((await invoke(req, auth.getSession))?.role, "assistant");
  assert.deepEqual((await invoke(req, auth.getSession))?.sections, []);
  await db.admin.delete({ where: { id: "temporary" } });
  assert.equal(await invoke(req, auth.getSession), null);
});

test("обновление старой базы добавляет колонку без изменения прежних прав и повторно безопасно", async () => {
  await db.admin.update({ where: { id: "staff" }, data: { canSeeAnalytics: true } });
  await db.$executeRawUnsafe('ALTER TABLE "Admin" DROP COLUMN "sectionAccess"');
  const { ensureSchema } = await import("../src/lib/schema-guard");
  await ensureSchema();
  await ensureSchema();
  const admin = await db.admin.findUniqueOrThrow({ where: { id: "staff" } });
  assert.equal(admin.sectionAccess, null);
  assert.ok(sectionsFor(admin).includes("analytics"));
  assert.ok(sectionsFor(admin).includes("events"));
});

test("страница администраторов: «это вы», отметка активности, доступ меняется сразу", async () => {
  const list = await import("../src/app/api/admins/route");
  const one = await import("../src/app/api/admins/[id]/route");
  const events = await import("../src/app/api/events/route");

  // Ассистенту список аккаунтов закрыт
  assert.equal((await invoke(request("/api/admins", assistantToken), list.GET)).status, 403);

  await db.admin.update({ where: { id: "staff" }, data: { lastSeenAt: null, sectionAccess: '["events"]' } });
  const res = await invoke(request("/api/admins", rootToken), list.GET);
  const rows = await res.json() as Array<{ id: string; isMe: boolean; lastSeenAt: string | null; password?: string }>;
  assert.deepEqual(rows.map(r => [r.id, r.isMe]), [["root", true], ["staff", false]]);
  assert.ok(rows.every(r => r.password === undefined), "пароль не уходит на страницу");

  // Первый запрос ассистента отмечает активность, повторный в течение 5 минут — не трогает
  await invoke(request("/api/events", assistantToken), events.GET);
  await new Promise(r => setTimeout(r, 50));
  const first = (await db.admin.findUniqueOrThrow({ where: { id: "staff" } })).lastSeenAt;
  assert.ok(first, "отметка появилась");
  await invoke(request("/api/events", assistantToken), events.GET);
  await new Promise(r => setTimeout(r, 50));
  assert.equal((await db.admin.findUniqueOrThrow({ where: { id: "staff" } })).lastSeenAt?.getTime(), first.getTime());

  // Супер-админ закрывает мероприятия — тот же токен ассистента сразу получает отказ
  const patch = await invoke(request("/api/admins/staff", rootToken, { sections: ["mastermind"] }), r => one.PATCH(r, { params: Promise.resolve({ id: "staff" }) }));
  assert.equal(patch.status, 200);
  assert.equal((await invoke(request("/api/events", assistantToken), events.GET)).status, 403);

  // Себя понизить нельзя
  const self = await invoke(request("/api/admins/root", rootToken, { role: "assistant" }), r => one.PATCH(r, { params: Promise.resolve({ id: "root" }) }));
  assert.equal(self.status, 400);
});
