import test from "node:test";
import assert from "node:assert/strict";
import { Telegram } from "telegraf";
import type { Update } from "telegraf/types";
import { prisma } from "../src/lib/prisma";
import { createBot } from "../src/bot";
import { register } from "../src/bot/registry";
import type { BotConfig } from "../src/bot/types";

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-moderation-test[^/]*\.db$/);

// Telegram подменён: тест видит, что бот сделал, и никому ничего не шлёт
const calls: { method: string; payload: Record<string, unknown> }[] = [];
let deleteFails = false;
const originalCall = Telegram.prototype.callApi;
Telegram.prototype.callApi = (async (method: string, payload: Record<string, unknown>) => {
  calls.push({ method, payload });
  if (method === "getMe") return { id: 999, is_bot: true, first_name: "Ловец", username: "catcher_bot", can_read_all_group_messages: false };
  if (method === "getChatMember") return { status: "administrator", user: { id: 999 } };
  if (method === "getChatAdministrators") return [{ status: "creator", user: { id: 1 } }, { status: "administrator", user: { id: 999 } }];
  if (method === "deleteMessage" && deleteFails) throw new Error("Bad Request: message can't be deleted");
  return { message_id: 1, chat: { id: 1, type: "private" }, date: 1 };
}) as typeof originalCall;

// Классификатор: «купите» — реклама наверняка, остальное — болтовня
process.env.TIMEWEB_AI_API_KEY = "test-key";
const originalFetch = globalThis.fetch;
let jevCalls = 0;
let llmCalls = 0;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const body = JSON.parse(String(init?.body));
  if (url.includes("/v1/systemone")) {
    jevCalls++;
    const ads = /купите/i.test(body.state);
    const probabilities = ads
      ? { join_club: 0.01, event: 0.01, network: 0.01, ads: 0.93, chatter: 0.02, other: 0.02 }
      : { join_club: 0.02, event: 0.02, network: 0.01, ads: 0.05, chatter: 0.85, other: 0.05 };
    const choice = ads ? "ads" : "chatter";
    return Response.json({ answers: { kind: { choice, probabilities } } });
  }
  if (url.includes("/chat/completions")) {
    llmCalls++;
    return Response.json({ choices: [{ message: { content: JSON.stringify({ lead: false, ads: false, reason: "" }) } }] });
  }
  throw new Error(`unexpected fetch ${url}`);
}) as typeof fetch;

const cfg = (id: string): BotConfig => ({
  id, token: "123:test", username: `${id}_bot`, displayName: id, modules: ["catcher"], isPrimary: false,
  managerTelegramId: "777", aiModel: "", aiPromptExtra: "", joinCode: "",
});

let seq = 100;
const group = { id: -1001234567890, type: "supergroup" as const, title: "Предприниматели" };
const CHAT = String(group.id);
function groupMessage(fromId: number, text: string, extra: Record<string, unknown> = {}): Update {
  seq++;
  return {
    update_id: seq,
    message: { message_id: seq, date: 1, chat: group, from: { id: fromId, is_bot: false, first_name: `Человек${fromId}` }, text, ...extra },
  } as Update;
}

async function until<T>(fn: () => Promise<T | null | undefined> | T | null | undefined, ms = 3000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("не дождались");
    await new Promise(r => setTimeout(r, 25));
  }
}
const settle = () => new Promise(r => setTimeout(r, 300));
const sent = (method: string, chatId: string) => calls.filter(c => c.method === method && String(c.payload.chat_id) === chatId);
const setChat = (data: Record<string, unknown>) =>
  prisma.catcherChat.update({ where: { botId_chatId: { botId: "catcher", chatId: CHAT } }, data });

let bot: ReturnType<typeof createBot>;

test.before(async () => {
  await prisma.bot.create({ data: { id: "catcher", displayName: "Ловец", token: "1:a", modules: '["catcher"]', managerTelegramId: "777" } });
  await prisma.user.create({ data: { telegramId: "50", firstName: "Резидент" } });
  await prisma.user.create({ data: { telegramId: "51", firstName: "Бывший", stage: "left" } });
  register([cfg("catcher")]);
  bot = createBot(cfg("catcher"));
});

test.after(async () => {
  Telegram.prototype.callApi = originalCall;
  globalThis.fetch = originalFetch;
  await prisma.$disconnect();
});

test("по умолчанию бот ничего не удаляет и в чат не пишет", async () => {
  await bot.handleUpdate(groupMessage(70, "Купите курсы t.me/spam"));
  await until(() => prisma.catcherChat.findUnique({ where: { botId_chatId: { botId: "catcher", chatId: CHAT } } }));
  await settle();
  assert.equal(calls.filter(c => c.method === "deleteMessage").length, 0);
  assert.equal(sent("sendMessage", CHAT).length, 0);
  assert.equal(await prisma.catcherIncident.count(), 0);
});

test("стоп-слово: удаляем сразу, без ИИ; менеджеру — уведомление, в чат — короткое сообщение", async () => {
  // Ловлю заявок выключаем: она тоже зовёт классификатор, а здесь считаем только вызовы модерации
  await setChat({ moderate: true, stopWords: "казино, ставки", rules: "Без рекламы", enabled: false });
  const j0 = jevCalls;
  calls.length = 0;
  await bot.handleUpdate(groupMessage(71, "Лучшее КАЗИНО города"));
  const incident = await until(() => prisma.catcherIncident.findFirst({ where: { userId: "71" } }));
  assert.equal(incident.kind, "stopword");
  assert.equal(incident.action, "deleted");
  assert.equal(incident.reason, "«казино»");
  assert.equal(jevCalls, j0);
  assert.equal(calls.filter(c => c.method === "deleteMessage").length, 1);
  await until(() => sent("sendMessage", "777").length > 0);
  assert.match(String(sent("sendMessage", "777")[0].payload.text), /Удалил сообщение[\s\S]*Человек71[\s\S]*стоп-слово/);
  const notice = sent("sendMessage", CHAT);
  assert.equal(notice.length, 1);
  assert.match(String(notice[0].payload.text), /реклама|запрещённые/);
  assert.match(String(notice[0].payload.text), /\/rules/);
});

test("резидента, админа чата и обычный разговор не трогаем; ИИ зовём только при признаках рекламы", async () => {
  calls.length = 0;
  const j0 = jevCalls;
  await bot.handleUpdate(groupMessage(50, "Ставки на спорт — моё хобби t.me/x")); // резидент
  await bot.handleUpdate(groupMessage(1, "Ставки сделаны, господа"));            // создатель чата
  await bot.handleUpdate(groupMessage(72, "Коллеги, кто был вчера на встрече?"));  // без признаков
  await settle();
  assert.equal(calls.filter(c => c.method === "deleteMessage").length, 0);
  assert.equal(jevCalls, j0);
});

test("вышедший из клуба — не резидент: его реклама удаляется", async () => {
  calls.length = 0;
  await bot.handleUpdate(groupMessage(51, "Купите мой курс, ссылка t.me/course"));
  const incident = await until(() => prisma.catcherIncident.findFirst({ where: { userId: "51" } }));
  assert.equal(incident.kind, "ads");
  assert.match(incident.reason, /ссылка/);
});

test("ссылка без рекламы остаётся", async () => {
  calls.length = 0;
  const l0 = llmCalls;
  await bot.handleUpdate(groupMessage(73, "Вот запись вчерашнего эфира https://youtu.be/abc"));
  await settle();
  assert.equal(calls.filter(c => c.method === "deleteMessage").length, 0);
  assert.equal(llmCalls, l0); // классификатор уверен — большая модель не понадобилась
  assert.equal(await prisma.catcherIncident.count({ where: { userId: "73" } }), 0);
});

test("нет прав удалять: случай записан как «не смог», менеджер узнаёт", async () => {
  deleteFails = true;
  calls.length = 0;
  await bot.handleUpdate(groupMessage(74, "Купите у нас рекламу @adsseller"));
  const incident = await until(() => prisma.catcherIncident.findFirst({ where: { userId: "74" } }));
  deleteFails = false;
  assert.equal(incident.action, "failed");
  await until(() => sent("sendMessage", "777").length > 0);
  assert.match(String(sent("sendMessage", "777")[0].payload.text), /нет права удалять/);
  // в чат «удалил» не пишем — ведь не удалил
  assert.equal(sent("sendMessage", CHAT).length, 0);
});

test("третье нарушение за сутки — кнопка «Заблокировать»; её нажатие банит в чате", async () => {
  calls.length = 0;
  for (const text of ["Купите слоты t.me/a", "Купите ещё t.me/b", "Купите снова t.me/c"]) {
    await bot.handleUpdate(groupMessage(75, text));
  }
  await until(async () => (await prisma.catcherIncident.count({ where: { userId: "75" } })) === 3);
  const notices = await until(() => {
    const list = sent("sendMessage", "777");
    return list.length >= 2 ? list : null;
  });
  // первое нарушение и третье; второе менеджеру не дублируем
  assert.equal(notices.length, 2);
  const withButton = notices.filter(n => n.payload.reply_markup);
  assert.equal(withButton.length, 1);
  assert.match(String(withButton[0].payload.text), /3-е нарушение/);
  const kb = withButton[0].payload.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> };
  const data = kb.inline_keyboard[0][0].callback_data;
  assert.match(data, /^cm:ban:/);
  assert.ok(Buffer.byteLength(data) <= 64);

  // Чужой нажать не может
  calls.length = 0;
  await bot.handleUpdate({ update_id: ++seq, callback_query: { id: "q1", from: { id: 5, is_bot: false, first_name: "Чужой" }, chat_instance: "x", data } } as Update);
  assert.equal(calls.filter(c => c.method === "banChatMember").length, 0);

  await bot.handleUpdate({ update_id: ++seq, callback_query: { id: "q2", from: { id: 777, is_bot: false, first_name: "Менеджер" }, chat_instance: "x", data, message: { message_id: 9, date: 1, chat: { id: 777, type: "private", first_name: "М" }, text: "x" } } } as Update);
  const ban = calls.find(c => c.method === "banChatMember");
  assert.ok(ban);
  assert.equal(String(ban.payload.chat_id), CHAT);
  assert.equal(ban.payload.user_id, 75);
});

test("/rules: отвечает правилами, но не чаще раза в минуту; без правил молчит", async () => {
  calls.length = 0;
  await bot.handleUpdate(groupMessage(76, "/rules"));
  await bot.handleUpdate(groupMessage(77, "/rules@catcher_bot"));
  await bot.handleUpdate(groupMessage(78, "/rules@other_bot"));
  await settle();
  const replies = sent("sendMessage", CHAT);
  assert.equal(replies.length, 1);
  assert.match(String(replies[0].payload.text), /Правила чата[\s\S]*Без рекламы/);

  await setChat({ rules: "" });
  calls.length = 0;
  const other = { ...group, id: -100777 };
  await bot.handleUpdate({ update_id: ++seq, message: { message_id: ++seq, date: 1, chat: other, from: { id: 79, is_bot: false, first_name: "А" }, text: "/rules" } } as Update);
  await settle();
  assert.equal(calls.filter(c => c.method === "sendMessage").length, 0);
});
