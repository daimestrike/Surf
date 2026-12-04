import test from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { RemoteError } from "../src/lib/finance/http";

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-amosync-test[^/]*\.db$/);

process.env.AMOCRM_BASE_URL = "https://test.amocrm.ru";
process.env.AMOCRM_TOKEN = "test-token";
process.env.NEXTAUTH_URL = "https://surf.example";
delete process.env.AMOCRM_PIPELINE_ID;
delete process.env.AMOCRM_AUTO_EXPORT;

type Call = { method: string; path: string; query: string; body: unknown };
const calls: Call[] = [];
let failCreate: number | null = null;
let seq = 0;

/** amoCRM подменён: тест видит каждый запрос, наружу ничего не уходит */
async function fakeAmo(url: URL, options: { method?: string; body?: string } = {}): Promise<string> {
  const method = options.method ?? "GET";
  const path = url.pathname.replace(/^\/api\/v4\//, "");
  const body = options.body ? JSON.parse(options.body) : null;
  calls.push({ method, path, query: url.search, body });
  assert.equal(url.origin, "https://test.amocrm.ru");
  if (path === "contacts/custom_fields") return JSON.stringify({ _embedded: { custom_fields: [
    { id: 11, name: "Телефон", type: "multitext", code: "PHONE" }, { id: 77, name: "Telegram", type: "url", code: null }] } });
  if (method === "GET" && path === "contacts") {
    const q = url.searchParams.get("query");
    // На сайте уже оставлял заявку человек с этим телефоном
    if (q === "9181234567") return JSON.stringify({ _embedded: { contacts: [{ id: 500, custom_fields_values: [{ field_code: "PHONE", values: [{ value: "+7 (918) 123-45-67" }] }] }] } });
    // Мария есть в amoCRM с Telegram; у второго контакта ник только в имени — это не совпадение
    if (q === "maria_k") return JSON.stringify({ _embedded: { contacts: [
      { id: 600, custom_fields_values: [{ field_id: 77, values: [{ value: "https://t.me/Maria_K" }] }] },
      { id: 601, custom_fields_values: [{ field_code: "POSITION", values: [{ value: "maria_k" }] }] }] } });
    return "";
  }
  if (path === "leads/complex") {
    if (failCreate) throw new RemoteError(failCreate);
    seq++;
    return JSON.stringify([{ id: 1000 + seq, contact_id: 2000 + seq }]);
  }
  if (method === "POST" && path === "leads/notes") return JSON.stringify({ _embedded: { notes: [{ id: 3000 + (++seq) }] } });
  if (method === "PATCH" && path === "leads/notes") return JSON.stringify({ _embedded: { notes: [{ id: body[0].id }] } });
  if (method === "PATCH" && path.startsWith("contacts/")) return JSON.stringify({ id: Number(path.split("/")[1]) });
  throw new Error(`неожиданный запрос ${method} ${path}`);
}

const MIN = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms);
let svc: typeof import("../src/lib/crm/service");

test.before(async () => {
  const amo = await import("../src/lib/crm/amocrm");
  amo.setAmoTransport(fakeAmo as never);
  svc = await import("../src/lib/crm/service");
  await prisma.bot.create({ data: { id: "sales", displayName: "Вступление в клуб &quot;КВАНТУМ&quot;", modules: '["sales"]' } });
});

test.after(async () => {
  (await import("../src/lib/crm/amocrm")).setAmoTransport();
  await prisma.$disconnect();
});

const lead = (data: Record<string, unknown>) => prisma.lead.create({ data: { botId: "sales", telegramId: String(Math.random()), firstName: "Без имени", ...data } as never });
const creates = () => calls.filter(c => c.path === "leads/complex");

test("«Новые» уходят сделкой через пару минут; остальные этапы и свежие — нет", async () => {
  const ivan = await lead({ firstName: "Иван", lastName: "Петров", username: "ivan_p", role: "owner", city: "krd", source: "ads_vk", createdAt: ago(5 * MIN) });
  await lead({ firstName: "Только", lastName: "Что", createdAt: ago(30_000) });
  await lead({ firstName: "Уже", lastName: "Связались", status: "contacted", createdAt: ago(60 * MIN) });
  calls.length = 0;

  const r = await svc.syncLeadsToCrm();
  assert.deepEqual(r, { created: 1, updated: 0, failed: 0 });
  const [create] = creates();
  const deal = (create.body as Array<{ name: string; _embedded: { contacts: Array<Record<string, unknown>>; tags: Array<{ name: string }> } }>)[0];
  assert.equal(deal.name, "Заявка: Иван Петров");
  assert.deepEqual(deal._embedded.tags.map(t => t.name), ["surf", "бот"]);
  const contact = deal._embedded.contacts[0] as { first_name: string; custom_fields_values: Array<{ field_id?: number; field_code?: string; values: Array<{ value: string }> }> };
  assert.equal(contact.first_name, "Иван");
  assert.equal(contact.custom_fields_values.find(f => f.field_id === 77)?.values[0].value, "https://t.me/ivan_p");
  assert.equal(contact.custom_fields_values.find(f => f.field_code === "POSITION")?.values[0].value, "Собственник");

  const note = calls.find(c => c.method === "POST" && c.path === "leads/notes")!;
  const text = (note.body as Array<{ params: { text: string } }>)[0].params.text;
  assert.match(text, /«Вступление в клуб "КВАНТУМ"»/, "без HTML-сущностей");
  assert.match(text, /Роль: Собственник/);
  assert.match(text, /Источник: ads_vk/);
  assert.match(text, /Этап в панели: /);
  assert.match(text, new RegExp(`Карточка в панели: https://surf\\.example/pipeline\\?card=lead:${ivan.id}`));

  const link = await prisma.crmLink.findUniqueOrThrow({ where: { leadId_provider: { leadId: ivan.id, provider: "amocrm" } } });
  assert.equal(link.createdBy, svc.AUTO_ACTOR);
  assert.ok(link.contactId && link.noteId && link.syncHash);
  assert.equal(link.url, `https://test.amocrm.ru/leads/detail/${link.externalId}`);
});

test("телефон уже есть в amoCRM — сделка на существующий контакт, его не правим", async () => {
  const anna = await lead({ firstName: "Анна", phone: "8 918 123-45-67", createdAt: ago(10 * MIN) });
  calls.length = 0;
  assert.equal((await svc.syncLeadsToCrm()).created, 1);
  const deal = (creates()[0].body as Array<{ _embedded: { contacts: unknown[] } }>)[0];
  assert.deepEqual(deal._embedded.contacts, [{ id: 500 }]);
  const link = await prisma.crmLink.findFirstOrThrow({ where: { leadId: anna.id } });
  assert.equal(link.contactId, null, "чужой контакт обновлять не будем");

  await prisma.lead.update({ where: { id: anna.id }, data: { notes: "Хочет на завтрак" } });
  calls.length = 0;
  assert.equal((await svc.syncLeadsToCrm()).updated, 1);
  assert.ok(calls.some(c => c.method === "PATCH" && c.path === "leads/notes"));
  assert.ok(!calls.some(c => c.method === "PATCH" && c.path.startsWith("contacts/")));
});

test("телефона нет, но Telegram уже есть в amoCRM — сделка на тот же контакт", async () => {
  const maria = await lead({ firstName: "Мария", username: "@maria_k", createdAt: ago(10 * MIN) });
  calls.length = 0;
  assert.equal((await svc.syncLeadsToCrm()).created, 1);
  const deal = (creates()[0].body as Array<{ _embedded: { contacts: unknown[] } }>)[0];
  assert.deepEqual(deal._embedded.contacts, [{ id: 600 }]);
  assert.equal((await prisma.crmLink.findFirstOrThrow({ where: { leadId: maria.id } })).contactId, null);
});

test("ничего не менялось — в amoCRM не ходим; пришёл телефон — анкета и свой контакт обновляются", async () => {
  calls.length = 0;
  assert.deepEqual(await svc.syncLeadsToCrm(), { created: 0, updated: 0, failed: 0 });
  assert.equal(calls.length, 0);

  const ivan = await prisma.lead.findFirstOrThrow({ where: { firstName: "Иван" }, include: { crmLinks: true } });
  await prisma.lead.update({ where: { id: ivan.id }, data: { phone: "+79990001122", request: "people" } });
  calls.length = 0;
  assert.deepEqual(await svc.syncLeadsToCrm(), { created: 0, updated: 1, failed: 0 });
  const patchNote = calls.find(c => c.method === "PATCH" && c.path === "leads/notes")!;
  const body = (patchNote.body as Array<{ id: number; entity_id: number; params: { text: string } }>)[0];
  assert.equal(String(body.id), ivan.crmLinks[0].noteId);
  assert.equal(String(body.entity_id), ivan.crmLinks[0].externalId);
  assert.match(body.params.text, /Телефон: \+79990001122/);
  const patchContact = calls.find(c => c.method === "PATCH" && c.path === `contacts/${ivan.crmLinks[0].contactId}`)!;
  assert.match(JSON.stringify(patchContact.body), /\+79990001122/);
  assert.ok(!calls.some(c => c.path === "leads/complex" || (c.method === "PATCH" && c.path.startsWith("leads/") && c.path !== "leads/notes")),
    "название, сумму и этап сделки ведёт менеджер — не трогаем");
});

test("amoCRM отклонил токен: ошибка видна в «Интеграциях», каждую минуту не повторяем", async () => {
  await lead({ firstName: "Пётр", createdAt: ago(10 * MIN) });
  failCreate = 401;
  calls.length = 0;
  const r = await svc.syncLeadsToCrm();
  assert.equal(r.failed, 1);
  const conn = await prisma.crmConnection.findUniqueOrThrow({ where: { id: "amocrm" } });
  assert.match(conn.lastError ?? "", /Передача заявок: amoCRM отклонил токен/);
  calls.length = 0;
  failCreate = null;
  assert.equal((await svc.syncLeadsToCrm()).created, 0, "повтор — не раньше чем через 15 минут");
  assert.equal(creates().length, 0);
});

test("AMOCRM_AUTO_EXPORT=0 — автоматика выключена, кнопка работает", async () => {
  process.env.AMOCRM_AUTO_EXPORT = "0";
  const olga = await lead({ firstName: "Ольга", createdAt: ago(10 * MIN) });
  calls.length = 0;
  assert.deepEqual(await svc.syncLeadsToCrm(), { created: 0, updated: 0, failed: 0 });
  assert.equal(calls.length, 0);
  const { created } = await svc.exportLeadToCrm(olga.id, "amocrm", "Ангелина");
  assert.equal(created, true);
  assert.equal((await svc.exportLeadToCrm(olga.id, "amocrm", "Ангелина")).created, false, "вторую сделку не заводим");
  delete process.env.AMOCRM_AUTO_EXPORT;
});
