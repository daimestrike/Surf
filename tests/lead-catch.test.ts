import test from "node:test";
import assert from "node:assert/strict";
import { Telegram } from "telegraf";
import type { Update } from "telegraf/types";
import { prisma } from "../src/lib/prisma";
import { catchLead, classifyInterest, detectInterest, messageLink } from "../src/lib/lead-catch";
import { createBot } from "../src/bot";
import { register } from "../src/bot/registry";
import type { BotConfig } from "../src/bot/types";

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-catch-test[^/]*\.db$/);

// Telegram подменён: тест видит, что бот отправил, и никому ничего не шлёт
const calls: { method: string; payload: Record<string, unknown> }[] = [];
const originalCall = Telegram.prototype.callApi;
Telegram.prototype.callApi = (async (method: string, payload: Record<string, unknown>) => {
  calls.push({ method, payload });
  if (method === "getMe") return { id: 999, is_bot: true, first_name: "Ловец", username: "catcher_bot", can_read_all_group_messages: false };
  if (method === "getChatMember") return { status: "administrator", user: { id: 999 } };
  return { message_id: 1, chat: { id: 1, type: "private" }, date: 1 };
}) as typeof originalCall;

// Классификатор и большая модель подменены. Классификатор: «вступить» — интерес
// наверняка, «может быть» — сомневается, «сломай» — недоступен, остальное — болтовня.
// Большая модель: интерес, если есть «вступить» или «клуб»
process.env.TIMEWEB_AI_API_KEY = "test-key";
const originalFetch = globalThis.fetch;
let aiCalls = 0;
let jevCalls = 0;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const body = JSON.parse(String(init?.body));
  if (url.includes("/v1/systemone")) {
    jevCalls++;
    const text: string = body.state;
    assert.equal(body.model, "jev-1.13.0");
    assert.equal(body.questions.kind.type, "choice");
    if (/сломай/i.test(text)) return new Response("down", { status: 503 });
    const probabilities = /вступить/i.test(text)
      ? { join_club: 0.85, event: 0.05, network: 0.03, ads: 0.02, chatter: 0.03, other: 0.02 }
      : /может быть/i.test(text)
        ? { join_club: 0.25, event: 0.1, network: 0.1, ads: 0.05, chatter: 0.3, other: 0.2 }
        : { join_club: 0.02, event: 0.02, network: 0.01, ads: 0.05, chatter: 0.85, other: 0.05 };
    const choice = Object.entries(probabilities).sort((a, b) => b[1] - a[1])[0][0];
    return Response.json({ answers: { kind: { choice, confidence: probabilities[choice as keyof typeof probabilities], probabilities } } });
  }
  if (url.includes("/chat/completions")) {
    aiCalls++;
    const text: string = body.messages.at(-1).content;
    const lead = /вступить|клуб/i.test(text);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ lead, reason: lead ? "хочет вступить" : "болтовня" }) } }] });
  }
  throw new Error(`unexpected fetch ${url}`);
}) as typeof fetch;

const cfg = (id: string, modules: BotConfig["modules"]): BotConfig => ({
  id, token: "123:test", username: `${id}_bot`, displayName: id, modules, isPrimary: false,
  managerTelegramId: "", aiModel: "", aiPromptExtra: "", joinCode: "",
});

let seq = 100;
const group = { id: -1001234567890, type: "supergroup" as const, title: "Предприниматели Краснодара" };
function groupMessage(fromId: number, text: string, extra: Record<string, unknown> = {}): Update {
  return {
    update_id: seq++,
    message: { message_id: seq, date: 1, chat: group, from: { id: fromId, is_bot: false, first_name: `Человек${fromId}` }, text, ...extra },
  } as Update;
}

async function until<T>(fn: () => Promise<T | null | undefined>, ms = 3000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("не дождались");
    await new Promise(r => setTimeout(r, 25));
  }
}

test.before(async () => {
  await prisma.bot.createMany({
    data: [
      { id: "catcher", displayName: "Ловец", token: "1:a", modules: '["catcher"]', managerTelegramId: "777", order: 1 },
      { id: "sales", displayName: "Продажи", token: "1:b", modules: '["sales"]', managerTelegramId: "888", order: 0 },
    ],
  });
  await prisma.user.create({ data: { telegramId: "50", firstName: "Резидент" } });
  await prisma.user.create({ data: { telegramId: "51", firstName: "Сотрудник", isStaff: true } });
});

test.after(async () => {
  Telegram.prototype.callApi = originalCall;
  globalThis.fetch = originalFetch;
  await prisma.$disconnect();
});

test("ссылка на сообщение: публичная, приватная супергруппа, обычная группа", () => {
  assert.equal(messageLink({ id: -100555, type: "supergroup", username: "kchat" }, 7), "https://t.me/kchat/7");
  assert.equal(messageLink({ id: -1001234, type: "supergroup" }, 7), "https://t.me/c/1234/7");
  assert.equal(messageLink({ id: -42, type: "group" }, 7), null);
});

test("ответ ИИ: мусор и сбой — не заявка", async () => {
  assert.deepEqual(await classifyInterest("x", async () => 'вот: {"lead": true, "reason": "ок"}'), { lead: true, reason: "ок" });
  assert.equal((await classifyInterest("x", async () => "не json")).lead, false);
  assert.equal((await classifyInterest("x", async () => { throw new Error("timeout"); })).lead, false);
});

test("сперва классификатор: уверен — решает сам, сомневается или упал — большая модель", async () => {
  const ask = async (messages: Array<{ role: string; content: string }>) => {
    aiCalls++;
    return JSON.stringify({ lead: /клуб/i.test(messages.at(-1)!.content), reason: "спросил про клуб" });
  };
  const a0 = aiCalls;
  assert.deepEqual(await detectInterest("Как вступить к вам?", ask), { lead: true, reason: "хочет в клуб", via: "jev" });
  assert.equal((await detectInterest("Всем хорошего дня", ask)).lead, false);
  assert.equal(aiCalls, a0); // большая модель не понадобилась

  const doubt = await detectInterest("может быть загляну в ваш клуб", ask);
  assert.deepEqual(doubt, { lead: true, reason: "спросил про клуб", via: "llm" });
  const down = await detectInterest("сломай классификатор, клуб", ask);
  assert.equal(down.via, "llm");
  assert.equal(aiCalls, a0 + 2);
});

test("заявка из чата заводится на бота продаж; резиденты и сотрудники — мимо", async () => {
  const chat = { title: "Чат", link: null };
  assert.equal(await catchLead({ catcherBotId: "catcher", from: { id: 50 }, chat, text: "хочу", reason: "mention" }), null);
  assert.equal(await catchLead({ catcherBotId: "catcher", from: { id: 51 }, chat, text: "хочу", reason: "mention" }), null);

  const first = await catchLead({ catcherBotId: "catcher", from: { id: 60, first_name: "Ольга" }, chat, text: "как вступить?", reason: "ai" });
  assert.ok(first?.created);
  assert.equal(first.lead.botId, "sales");
  assert.equal(first.lead.status, "new");
  assert.equal(first.lead.source, "чат «Чат»");
  // Заявка уже открыта — второй раз не заводим
  assert.equal(await catchLead({ catcherBotId: "catcher", from: { id: 60 }, chat, text: "ау", reason: "mention" }), null);

  // Отказ — человек снова проявил интерес: та же карточка возвращается в «Новые»
  await prisma.lead.update({ where: { id: first.lead.id }, data: { status: "rejected", rejectReason: "дорого" } });
  const again = await catchLead({ catcherBotId: "catcher", from: { id: 60 }, chat, text: "передумал, хочу вступить", reason: "ai" });
  assert.equal(again?.created, false);
  assert.equal(again?.lead.id, first.lead.id);
  assert.equal(again?.lead.status, "new");
  assert.equal(again?.lead.rejectReason, null);
  assert.match(again!.lead.notes, /снова проявил интерес/);
});

test("бот-ловец: интерес ловит молча, болтовню и резидентов пропускает, в группу не пишет", async () => {
  // Как на проде: бот продаж запущен рядом и шлёт уведомление своему менеджеру
  register([{ ...cfg("sales", ["sales"]), managerTelegramId: "888" }]);
  const bot = createBot(cfg("catcher", ["catcher"]));
  bot.botInfo = { id: 999, is_bot: true, first_name: "Ловец", username: "catcher_bot" } as never;

  await bot.handleUpdate(groupMessage(70, "Добрый день! Подскажите, как вступить в ваш клуб и сколько стоит?"));
  const lead = await until(() => prisma.lead.findFirst({ where: { telegramId: "70" } }));
  assert.equal(lead.catchReason, "ai");
  assert.equal(lead.chatTitle, group.title);
  assert.equal(lead.chatLink, `https://t.me/c/1234567890/${lead.chatLink!.split("/").at(-1)}`);

  // Уведомление ушло менеджеру бота продаж (888), а в группу — ничего
  const sent = await until(async () => calls.find(c => c.method === "sendMessage" && c.payload.chat_id === "888"));
  assert.ok(!calls.some(c => c.method === "sendMessage" && c.payload.chat_id === "777"));
  assert.match(String(sent.payload.text), /Заявка из чата/);
  assert.match(String(sent.payload.text), /хочет в клуб/);
  assert.ok(!calls.some(c => c.method === "sendMessage" && c.payload.chat_id === group.id));

  const before = aiCalls;
  const jevBefore = jevCalls;
  await bot.handleUpdate(groupMessage(71, "Всем привет, отличная погода сегодня у нас"));
  await bot.handleUpdate(groupMessage(50, "Коллеги, как вступить в соседний клуб по теннису?"));
  await bot.handleUpdate(groupMessage(72, "ок"));
  await new Promise(r => setTimeout(r, 200));
  // Болтовню отсёк классификатор, большая модель не звалась; резидент и «ок» — даже до классификатора не дошли
  assert.equal(jevCalls, jevBefore + 1);
  assert.equal(aiCalls, before);
  assert.equal(await prisma.lead.count({ where: { telegramId: { in: ["71", "50", "72"] } } }), 0);

  const chat = await prisma.catcherChat.findUnique({ where: { botId_chatId: { botId: "catcher", chatId: String(group.id) } } });
  assert.equal(chat?.isAdmin, true);
});

test("обращение к боту — заявка без ИИ; выключенный чат молчит", async () => {
  const bot = createBot(cfg("catcher", ["catcher"]));
  bot.botInfo = { id: 999, is_bot: true, first_name: "Ловец", username: "catcher_bot" } as never;

  const before = aiCalls + jevCalls;
  const text = "@catcher_bot расскажи подробнее";
  await bot.handleUpdate(groupMessage(80, text, { entities: [{ type: "mention", offset: 0, length: 12 }] }));
  const lead = await until(() => prisma.lead.findFirst({ where: { telegramId: "80" } }));
  assert.equal(lead.catchReason, "mention");
  assert.equal(aiCalls + jevCalls, before);

  await prisma.catcherChat.update({ where: { botId_chatId: { botId: "catcher", chatId: String(group.id) } }, data: { enabled: false } });
  await bot.handleUpdate(groupMessage(81, "@catcher_bot хочу вступить", { entities: [{ type: "mention", offset: 0, length: 12 }] }));
  await new Promise(r => setTimeout(r, 200));
  assert.equal(await prisma.lead.count({ where: { telegramId: "81" } }), 0);
  await prisma.catcherChat.updateMany({ data: { enabled: true } });
});

test("запрос на вступление в закрытую группу — заявка", async () => {
  const bot = createBot(cfg("catcher", ["catcher"]));
  bot.botInfo = { id: 999, is_bot: true, first_name: "Ловец", username: "catcher_bot" } as never;
  await bot.handleUpdate({
    update_id: seq++,
    chat_join_request: { chat: group, from: { id: 90, is_bot: false, first_name: "Ирина" }, user_chat_id: 90, date: 1, bio: "Владелец сети кофеен" },
  } as Update);
  const lead = await until(() => prisma.lead.findFirst({ where: { telegramId: "90" } }));
  assert.equal(lead.catchReason, "join_request");
  assert.equal(lead.chatMessage, "Владелец сети кофеен");
  // Заявку в группу бот не одобряет и не отклоняет — это решают админы
  assert.ok(!calls.some(c => c.method === "approveChatJoinRequest" || c.method === "declineChatJoinRequest"));
});
