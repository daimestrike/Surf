import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import https from "node:https";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import type { ClientRequest, IncomingMessage, OutgoingHttpHeaders } from "node:http";
import type { PrismaClient } from "@prisma/client";

// amoCRM и Битрикс24 — на перехваченном HTTPS и временной базе
let temporaryDirectory = "";
let prisma: PrismaClient;
let service: typeof import("../src/lib/crm/service");
const originalEnvironment = { ...process.env };
const externalFetch = globalThis.fetch;
const externalHttpsRequest = https.request;
const amoBase = "https://club.amocrm.ru", webhook = "https://club.bitrix24.ru/rest/7/secretcode123/";

test.before(async () => {
  const temporaryRoot = await realpath(tmpdir());
  temporaryDirectory = await mkdtemp(path.join(temporaryRoot, "wbsurf-crm-test-"));
  const databasePath = path.join(temporaryDirectory, "crm.db");
  assert.ok(!databasePath.startsWith(path.resolve("prisma")), "The real database must never be used");
  await writeFile(databasePath, "", { flag: "wx" });
  for (const key of Object.keys(process.env)) if (/^(AMOCRM|BITRIX24)_/.test(key)) delete process.env[key];
  Object.assign(process.env, { DATABASE_URL: `file:${databasePath}`, AMOCRM_BASE_URL: amoBase, AMOCRM_TOKEN: "synthetic-amo-token", BITRIX24_WEBHOOK_URL: webhook });
  await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--schema", path.resolve("prisma/schema.prisma")], {
    cwd: path.resolve("."), env: { ...process.env }, timeout: 60_000, maxBuffer: 1_000_000,
  });
  ({ prisma } = await import("../src/lib/prisma"));
  service = await import("../src/lib/crm/service");
  globalThis.fetch = async () => { throw new Error("Unexpected external fetch in CRM tests"); };
  https.request = (() => { throw new Error("Unexpected external HTTPS request in CRM tests"); }) as typeof https.request;
});

test.after(async () => {
  globalThis.fetch = externalFetch;
  https.request = externalHttpsRequest;
  if (prisma) await prisma.$disconnect();
  if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true });
  for (const key of Object.keys(process.env)) if (!(key in originalEnvironment)) delete process.env[key];
  Object.assign(process.env, originalEnvironment);
});

type Reply = { status?: number; body: string };
function interceptHttps(t: TestContext, respond: (url: URL, method: string, body: string | undefined, headers: OutgoingHttpHeaders) => Reply) {
  t.mock.method(https, "request", ((url: URL, options: { method?: string; headers?: OutgoingHttpHeaders }, callback: (response: IncomingMessage) => void) => {
    const request = new EventEmitter() as ClientRequest;
    request.destroy = (() => { request.emit("close"); return request; }) as typeof request.destroy;
    request.end = ((body?: string) => {
      queueMicrotask(() => {
        try {
          const reply = respond(new URL(url), options.method || "GET", body, options.headers ?? {});
          const response = Readable.from([Buffer.from(reply.body)]) as IncomingMessage;
          response.statusCode = reply.status || 200;
          response.once("end", () => request.emit("close"));
          callback(response);
        } catch (error) { request.emit("error", error); request.emit("close"); }
      });
      return request;
    }) as typeof request.end;
    return request;
  }) as typeof https.request);
}
const json = (value: unknown): Reply => ({ body: JSON.stringify(value) });

let serial = 0;
async function lead(extra: Record<string, unknown> = {}) {
  return prisma.lead.create({ data: { botId: "bot", telegramId: String(++serial), firstName: "Иван", lastName: "Петров", phone: "+79990000000", username: "ivan", ...extra } });
}

test("amoCRM summary counts open deals per stage, skips closed statuses and counts overdue tasks", async t => {
  const now = Math.floor(Date.now() / 1000);
  const leadQueries: URLSearchParams[] = [];
  interceptHttps(t, (url, method, _body, headers) => {
    assert.equal(method, "GET");
    assert.equal(url.origin, amoBase);
    assert.equal(headers.Authorization, "Bearer synthetic-amo-token");
    if (url.pathname === "/api/v4/leads/pipelines") return json({ _embedded: { pipelines: [
      { id: 1, name: "Продажи", _embedded: { statuses: [{ id: 11, name: "Новая", sort: 10 }, { id: 12, name: "Переговоры", sort: 20 }, { id: 142, name: "Успешно", sort: 30 }, { id: 143, name: "Отказ", sort: 40 }] } },
      { id: 2, name: "Архив", is_archive: true, _embedded: { statuses: [{ id: 21, name: "Старое" }] } },
    ] } });
    if (url.pathname === "/api/v4/leads") {
      leadQueries.push(url.searchParams);
      return url.searchParams.get("page") === "1"
        ? json({ _embedded: { leads: [{ status_id: 11, pipeline_id: 1, price: 1000 }, { status_id: 12, pipeline_id: 1, price: 250000 }] }, _links: { next: { href: "x" } } })
        : json({ _embedded: { leads: [{ status_id: 12, pipeline_id: 1, price: null }] } });
    }
    if (url.pathname === "/api/v4/tasks") {
      assert.equal(url.searchParams.get("order[complete_till]"), "asc");
      return json({ _embedded: { tasks: [{ complete_till: now - 7200, is_completed: false }, { complete_till: now - 60, is_completed: false }, { complete_till: now + 3600, is_completed: false }] } });
    }
    throw new Error(`unexpected ${url.pathname}`);
  });
  const summary = await service.refreshCrmSummary("amocrm");
  const statusFilters = [...leadQueries[0].entries()].filter(([k]) => k.startsWith("filter[statuses]")).map(([, v]) => v);
  assert.deepEqual(statusFilters, ["1", "11", "1", "12"], "only open statuses of active pipelines are requested");
  assert.deepEqual(summary.pipelines, [{ id: "1", name: "Продажи", stages: [
    { id: "1:11", name: "Новая", deals: 1, amountMinor: 100000 },
    { id: "1:12", name: "Переговоры", deals: 2, amountMinor: 25000000 },
  ] }]);
  assert.equal(summary.openDeals, 3);
  assert.equal(summary.openAmountMinor, 25100000);
  assert.equal(summary.overdueTasks, 2);
  assert.ok((await prisma.crmConnection.findUniqueOrThrow({ where: { id: "amocrm" } })).summary);
});

test("amoCRM empty lists answer 204 and are treated as no deals", async t => {
  interceptHttps(t, url => url.pathname === "/api/v4/leads/pipelines"
    ? json({ _embedded: { pipelines: [{ id: 1, name: "Продажи", _embedded: { statuses: [{ id: 11, name: "Новая" }] } }] } })
    : { status: 204, body: "" });
  const summary = await service.CRM.amocrm.summary();
  assert.equal(summary.openDeals, 0);
  assert.equal(summary.overdueTasks, 0);
});

test("amoCRM rejected token is reported and stored as the connection error", async t => {
  interceptHttps(t, () => ({ status: 401, body: "{}" }));
  await assert.rejects(service.refreshCrmSummary("amocrm"), /AMOCRM_TOKEN/);
  assert.match((await prisma.crmConnection.findUniqueOrThrow({ where: { id: "amocrm" } })).lastError!, /AMOCRM_TOKEN/);
});

test("a lead becomes one amoCRM deal with contact, phone and a note; repeating returns the same deal", async t => {
  const target = await lead({ role: "owner", city: "krd", request: "people", source: "ads-1", notes: "Перезвонить вечером", inn: "7712345678", legalName: "ООО Ромашка" });
  const calls: Array<{ path: string; body: unknown }> = [];
  const reads: string[] = [];
  interceptHttps(t, (url, method, body) => {
    // Чтения: есть ли контакт с этим телефоном (нет — 204) и номер поля «Telegram»
    if (method === "GET") {
      reads.push(url.pathname);
      return url.pathname === "/api/v4/contacts/custom_fields"
        ? json({ _embedded: { custom_fields: [{ id: 42, name: "Telegram", type: "url", code: null }] } })
        : { status: 204, body: "" };
    }
    assert.equal(method, "POST");
    calls.push({ path: url.pathname, body: JSON.parse(body!) });
    return url.pathname === "/api/v4/leads/complex" ? json([{ id: 555, contact_id: 777 }]) : json({ _embedded: { notes: [{ id: 1 }] } });
  });
  const first = await service.exportLeadToCrm(target.id, "amocrm", "manager@example.invalid");
  assert.equal(first.created, true);
  assert.equal(first.link.url, `${amoBase}/leads/detail/555`);
  assert.equal(first.link.contactId, "777");
  assert.equal(first.link.noteId, "1");
  // Поиск контакта: по телефону, затем по Telegram (поле «Telegram» читаем один раз)
  assert.deepEqual(reads, ["/api/v4/contacts", "/api/v4/contacts/custom_fields", "/api/v4/contacts"]);
  assert.deepEqual(calls[0], { path: "/api/v4/leads/complex", body: [{ name: "Заявка: Иван Петров", _embedded: { contacts: [{ first_name: "Иван", last_name: "Петров",
    custom_fields_values: [
      { field_code: "PHONE", values: [{ enum_code: "WORK", value: "+79990000000" }] },
      { field_code: "POSITION", values: [{ value: "Собственник" }] },
      { field_id: 42, values: [{ value: "https://t.me/ivan" }] },
    ] }], tags: [{ name: "surf" }, { name: "бот" }] } }] });
  const note = (calls[1].body as Array<{ entity_id: number; params: { text: string } }>)[0];
  assert.equal(note.entity_id, 555);
  for (const part of ["@ivan", "Собственник", "Краснодар", "Не хватает нужных людей", "ads-1", "ООО Ромашка, ИНН 7712345678", "Перезвонить вечером"]) assert.ok(note.params.text.includes(part), part);
  const second = await service.exportLeadToCrm(target.id, "amocrm", "manager@example.invalid");
  assert.equal(second.created, false);
  assert.equal(calls.length, 2, "no second deal is created");
});

test("Bitrix24 summary groups open deals by funnel and stage through all pages", async t => {
  const starts: number[] = [];
  interceptHttps(t, (url, method, body) => {
    assert.equal(method, "POST");
    assert.ok(url.toString().startsWith(webhook));
    const params = JSON.parse(body!);
    switch (url.pathname.split("/").pop()) {
      case "crm.category.list.json": return json({ result: { categories: [{ id: 0, name: "Общая" }, { id: 3, name: "Партнеры" }] } });
      case "crm.status.list.json": return json({ result: [
        { ENTITY_ID: "DEAL_STAGE", STATUS_ID: "NEW", NAME: "Новая", SORT: "10" },
        { ENTITY_ID: "DEAL_STAGE", STATUS_ID: "WON", NAME: "Успех", SORT: "60", SEMANTICS: "S" },
        { ENTITY_ID: "DEAL_STAGE_3", STATUS_ID: "C3:NEW", NAME: "Знакомство", SORT: "10" },
        { ENTITY_ID: "SOURCE", STATUS_ID: "WEB", NAME: "Сайт" },
      ] });
      case "crm.deal.list.json":
        assert.deepEqual(params.filter, { CLOSED: "N" });
        starts.push(params.start);
        return params.start === 0
          ? json({ result: [{ STAGE_ID: "NEW", CATEGORY_ID: "0", OPPORTUNITY: "15000.50", CURRENCY_ID: "RUB" }, { STAGE_ID: "NEW", CATEGORY_ID: "0", OPPORTUNITY: "100", CURRENCY_ID: "USD" }], next: 50, total: 3 })
          : json({ result: [{ STAGE_ID: "C3:NEW", CATEGORY_ID: "3", OPPORTUNITY: 2000, CURRENCY_ID: "RUB" }], total: 3 });
      case "tasks.task.list.json":
        assert.deepEqual(params.filter.REAL_STATUS, [2, 3]);
        assert.ok(params.filter["<DEADLINE"]);
        return json({ result: { tasks: [] }, total: 4 });
    }
    throw new Error(`unexpected ${url.pathname}`);
  });
  const summary = await service.refreshCrmSummary("bitrix24");
  assert.deepEqual(starts, [0, 50]);
  assert.deepEqual(summary.pipelines, [
    { id: "0", name: "Общая", stages: [{ id: "NEW", name: "Новая", deals: 2, amountMinor: 1500050 }] },
    { id: "3", name: "Партнеры", stages: [{ id: "C3:NEW", name: "Знакомство", deals: 1, amountMinor: 200000 }] },
  ]);
  assert.equal(summary.openDeals, 3);
  assert.equal(summary.overdueTasks, 4);
});

test("Bitrix24 without task rights still returns the deal summary", async t => {
  interceptHttps(t, url => {
    const method = url.pathname.split("/").pop();
    if (method === "tasks.task.list.json") return { status: 403, body: JSON.stringify({ error: "insufficient_scope" }) };
    if (method === "crm.category.list.json") return { status: 400, body: JSON.stringify({ error: "ERROR_METHOD_NOT_FOUND" }) };
    if (method === "crm.status.list.json") return json({ result: [{ ENTITY_ID: "DEAL_STAGE", STATUS_ID: "NEW", NAME: "Новая" }] });
    return json({ result: [] });
  });
  const summary = await service.CRM.bitrix24.summary();
  assert.equal(summary.overdueTasks, null);
  assert.deepEqual(summary.pipelines.map(p => p.name), ["Общая"]);
});

test("a lead becomes a Bitrix24 contact and deal in the configured funnel", async t => {
  process.env.BITRIX24_CATEGORY_ID = "3";
  t.after(() => { delete process.env.BITRIX24_CATEGORY_ID; });
  const target = await lead({ phone: null, lastName: null });
  const bodies: Record<string, { fields: Record<string, unknown> }> = {};
  interceptHttps(t, (url, _method, body) => {
    const method = url.pathname.split("/").pop()!;
    bodies[method] = JSON.parse(body!);
    return json({ result: method === "crm.contact.add.json" ? 41 : 99 });
  });
  const { link } = await service.exportLeadToCrm(target.id, "bitrix24", "manager@example.invalid");
  assert.equal(link.url, "https://club.bitrix24.ru/crm/deal/details/99/");
  assert.deepEqual(bodies["crm.contact.add.json"].fields, { NAME: "Иван", SOURCE_DESCRIPTION: "Заявка из Telegram-бота" });
  assert.equal(bodies["crm.deal.add.json"].fields.CONTACT_ID, 41);
  assert.equal(bodies["crm.deal.add.json"].fields.CATEGORY_ID, 3);
  assert.equal(bodies["crm.deal.add.json"].fields.TITLE, "Заявка: Иван");
});

test("misconfigured CRM addresses are rejected and secrets never reach the status", async () => {
  const saved = { amo: process.env.AMOCRM_BASE_URL, b24: process.env.BITRIX24_WEBHOOK_URL };
  try {
    process.env.AMOCRM_BASE_URL = "http://club.amocrm.ru";
    process.env.BITRIX24_WEBHOOK_URL = "https://club.bitrix24.ru/crm/";
    const status = await service.crmStatus();
    assert.deepEqual(status.map(s => s.configured), [false, false]);
    assert.ok(!JSON.stringify(status).includes("secretcode123"));
    assert.deepEqual(service.configuredCrms(), []);
  } finally {
    process.env.AMOCRM_BASE_URL = saved.amo; process.env.BITRIX24_WEBHOOK_URL = saved.b24;
  }
  assert.deepEqual(service.configuredCrms().map(c => c.id), ["amocrm", "bitrix24"]);
  assert.ok(!JSON.stringify(await service.crmStatus()).includes("secretcode123"));
});

test("deleting a lead removes its CRM links", async t => {
  const target = await lead();
  interceptHttps(t, url => url.pathname.endsWith("complex") ? json([{ id: 1 }]) : json({}));
  await service.exportLeadToCrm(target.id, "amocrm", "manager@example.invalid");
  await prisma.lead.delete({ where: { id: target.id } });
  assert.equal(await prisma.crmLink.count({ where: { leadId: target.id } }), 0);
});
