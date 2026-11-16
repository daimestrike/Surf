import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { AsyncLocalStorage } from "node:async_hooks";
import type { PrismaClient } from "@prisma/client";
import type { NextRequest } from "next/server";
import { matchScore } from "../src/lib/search";
import { fillTemplate } from "../src/lib/reply-templates";

let directory = "";
let db: PrismaClient;
let RequestType: typeof NextRequest;
let invoke: <T>(request: NextRequest, handler: (request: NextRequest) => Promise<T>) => Promise<T>;
let rootToken: string, eventsOnlyToken: string;
const savedEnvironment = { ...process.env };

test.before(async () => {
  directory = await mkdtemp(path.join(await realpath(tmpdir()), "surf-search-test-"));
  await writeFile(path.join(directory, "test.db"), "");
  process.env.DATABASE_URL = `file:${directory}/test.db`;
  process.env.JWT_SECRET = "search-test-secret";
  await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: process.env });
  ({ prisma: db } = await import("../src/lib/prisma"));
  await db.admin.create({ data: { id: "root", email: "root@test.invalid", name: "Ангелина Смолянова", password: "x", role: "super_admin" } });
  await db.admin.create({ data: { id: "ev", email: "ev@test.invalid", name: "Ева", password: "x", sectionAccess: JSON.stringify(["dashboard", "events", "dialogs"]) } });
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
  const auth = await import("../src/lib/auth");
  rootToken = await auth.signToken({ id: "root", email: "root@test.invalid", role: "super_admin" });
  eventsOnlyToken = await auth.signToken({ id: "ev", email: "ev@test.invalid", role: "assistant" });
});

test.after(async () => {
  await db?.$disconnect();
  if (directory) await rm(directory, { recursive: true, force: true });
  for (const key of Object.keys(process.env)) if (!(key in savedEnvironment)) delete process.env[key];
  Object.assign(process.env, savedEnvironment);
});

function request(url: string, token: string, method = "GET", body?: unknown) {
  return new RequestType(`http://panel.test${url}`, { method, headers: { Cookie: `admin_token=${token}`, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

test("совпадения: кириллица без регистра, все слова, телефон в любом виде", () => {
  assert.ok(matchScore("иван", ["Иван Петров"]));
  assert.ok(matchScore("ИВАН пет", ["Иван Петров"]));
  assert.equal(matchScore("иван сид", ["Иван Петров"]), null);
  assert.ok(matchScore("семен", ["Семён"]));
  assert.ok(matchScore("@ivan", ["Иван", "ivan_p"]));
  assert.ok(matchScore("+7 (900) 123-45", ["Иван"], "79001234567"));
  assert.ok(matchScore("8 900 123 45 67", ["Иван"], "79001234567"));
  assert.equal(matchScore("1234", ["Иван"], null), null);
  // С начала имени — выше, чем в середине
  assert.ok(matchScore("пет", ["Петров Иван"])! > matchScore("пет", ["Иван Спетров"])!);
});

test("шаблоны: подстановки экранируются, пустое имя не оставляет запятую", () => {
  const t = "{имя}, добрый день! Это {менеджер}. Ближайшее — {мероприятие}.";
  assert.equal(fillTemplate(t, { firstName: "Анна", manager: "Ангелина", nextEvent: "«Завтрак» 20 ноября в 09:00" }), "Анна, добрый день! Это Ангелина. Ближайшее — «Завтрак» 20 ноября в 09:00.");
  assert.equal(fillTemplate(t, { manager: "Ангелина" }), "Добрый день! Это Ангелина. Ближайшее — ближайшая встреча клуба.");
  assert.equal(fillTemplate("{имя}", { firstName: "<b>Иван</b>" }), "&lt;b&gt;Иван&lt;/b&gt;");
});

test("поиск ищет только в открытых сотруднику разделах", async () => {
  const { GET } = await import("../src/app/api/search/route");
  await db.user.create({ data: { id: "u1", firstName: "Иван", lastName: "Петров", phoneDigits: "79001234567", telegramId: "111" } });
  const cat = await db.eventCategory.create({ data: { name: "Встречи" } });
  await db.event.create({ data: { id: "e1", title: "Иванов день — завтрак", description: "", date: new Date(Date.now() + 86_400_000), categoryId: cat.id, maxParticipants: 10 } });

  const all = await (await invoke(request("/api/search?q=иван", rootToken), GET)).json();
  assert.deepEqual(all.groups.map((g: { key: string }) => g.key).sort(), ["events", "users"]);
  const user = all.groups.find((g: { key: string }) => g.key === "users").items[0];
  assert.equal(user.title, "Иван Петров");

  // У «Евы» закрыты резиденты: человека не видно, мероприятие — видно
  const limited = await (await invoke(request("/api/search?q=иван", eventsOnlyToken), GET)).json();
  assert.deepEqual(limited.groups.map((g: { key: string }) => g.key), ["events"]);
  assert.equal(limited.groups[0].items[0].href, "/events?event=e1");

  const byPhone = await (await invoke(request(`/api/search?q=${encodeURIComponent("8 900 123-45-67")}`, rootToken), GET)).json();
  assert.equal(byPhone.groups[0].items[0].id, "u1");
});

test("написать первым: диалог находится или заводится один раз", async () => {
  const { POST } = await import("../src/app/api/dialogs/open/route");
  const first = await (await invoke(request("/api/dialogs/open", eventsOnlyToken, "POST", { userId: "u1" }), POST)).json();
  assert.equal(first.created, true);
  const again = await (await invoke(request("/api/dialogs/open", eventsOnlyToken, "POST", { userId: "u1" }), POST)).json();
  assert.deepEqual([again.id, again.created], [first.id, false]);
  assert.equal(await db.dialog.count({ where: { userId: "u1" } }), 1);
  assert.equal((await invoke(request("/api/dialogs/open", eventsOnlyToken, "POST", { userId: "nope" }), POST)).status, 404);
});

test("шаблоны ответов: готовый набор, контекст, частые наверху", async () => {
  const list = await import("../src/app/api/reply-templates/route");
  const one = await import("../src/app/api/reply-templates/[id]/route");
  const added = await (await invoke(request("/api/reply-templates", eventsOnlyToken, "POST", { defaults: true }), list.POST)).json();
  assert.equal(added.added, 7);
  // Повторно не дублирует
  assert.equal((await (await invoke(request("/api/reply-templates", eventsOnlyToken, "POST", { defaults: true }), list.POST)).json()).added, 0);

  let data = await (await invoke(request("/api/reply-templates", rootToken), list.GET)).json();
  assert.equal(data.context.manager, "Ангелина");
  assert.match(data.context.nextEvent, /^«Иванов день — завтрак» \d+ \S+ в \d\d:\d\d$/);
  assert.match(data.context.appUrl, /^https?:\/\/[^/]+\/android$/);
  const app = data.templates.find((t: { title: string }) => t.title === "Приложение клуба");
  assert.match(fillTemplate(app.text, { firstName: "Ирина", appUrl: data.context.appUrl }), /^Ирина, у клуба есть приложение[\s\S]*Скачать: https?:\/\/\S+\/android/);

  const thanks = data.templates.find((t: { title: string }) => t.title === "Спасибо");
  await invoke(request(`/api/reply-templates/${thanks.id}`, rootToken, "PATCH", { used: true }), r => one.PATCH(r, { params: Promise.resolve({ id: thanks.id }) }));
  data = await (await invoke(request("/api/reply-templates", rootToken), list.GET)).json();
  assert.equal(data.templates[0].title, "Спасибо");

  // Скрипт в тексте шаблона не сохраняется
  const bad = await invoke(request("/api/reply-templates", rootToken, "POST", { title: "x", text: "<script>alert(1)</script>Привет" }), list.POST);
  assert.equal(bad.status, 201);
  assert.doesNotMatch((await bad.json()).text, /script/);
});

test("дни рождения: правка карточки, «Сегодня», отметка «написали»", async () => {
  const card = await import("../src/app/api/users/[id]/route");
  const dash = await import("../src/app/api/dashboard/route");
  const msk = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit" }).format(new Date());
  const patch = (body: unknown) => invoke(request("/api/users/u1", rootToken, "PATCH", body), r => card.PATCH(r, { params: Promise.resolve({ id: "u1" }) }));

  assert.equal((await patch({ birthday: "31.02.1990" })).status, 400);
  assert.equal((await patch({ birthday: `${msk}.1985` })).status, 200);
  assert.match((await db.user.findUniqueOrThrow({ where: { id: "u1" } })).birthday ?? "", /^1985-\d\d-\d\d$/);

  let d = await (await invoke(request("/api/dashboard", rootToken), dash.GET)).json();
  assert.equal(d.birthdaysKnown, 1);
  assert.equal(d.birthdays[0].id, "u1");
  assert.equal(d.birthdays[0].days, 0);
  // Диалог из прошлого теста уже есть; сообщение менеджера сегодня — «написали»
  const dialog = await db.dialog.findFirstOrThrow({ where: { userId: "u1" } });
  await db.dialogMessage.create({ data: { dialogId: dialog.id, text: "С днём рождения!", fromAdmin: true } });
  d = await (await invoke(request("/api/dashboard", rootToken), dash.GET)).json();
  assert.equal(d.birthdays[0].wroteToday, true);

  // Без раздела «Резиденты» — ни списка, ни подсказки
  const limited = await (await invoke(request("/api/dashboard", eventsOnlyToken), dash.GET)).json();
  assert.deepEqual([limited.birthdays, limited.birthdaysKnown], [[], null]);

  assert.equal((await patch({ birthday: "" })).status, 200);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: "u1" } })).birthday, null);
});
