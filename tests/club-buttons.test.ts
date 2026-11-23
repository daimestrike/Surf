import test from "node:test";
import assert from "node:assert/strict";
import { Telegram } from "telegraf";
import type { Update } from "telegraf/types";
import { prisma } from "../src/lib/prisma";
import { createBot } from "../src/bot";

/**
 * Бот клуба: кнопки под рассылкой, ссылки из группы (?start=bm_…, ev_…) и
 * «Найти резидента» для самих резидентов — карточки без контактов и
 * знакомство через менеджера.
 */

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-clubbtn-test[^/]*\.db$/);

const calls: { method: string; payload: Record<string, unknown> }[] = [];
Telegram.prototype.callApi = (async (method: string, payload: Record<string, unknown>) => {
  calls.push({ method, payload });
  return { message_id: 1, chat: { id: 42, type: "private" }, date: 1 };
}) as typeof Telegram.prototype.callApi;

// ИИ подменён: в поиске выбирает первую анкету
let aiCalls = 0;
const actualFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL | Request) => {
  assert.match(String(url), /^https:\/\/agent\.timeweb\.cloud\//, "неожиданный внешний запрос");
  aiCalls++;
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ matches: [{ id: "#1", why: "Возит грузы по России" }] }) } }] }));
}) as typeof fetch;

const bot = createBot({
  id: "club", token: "123:test", username: "club_bot", displayName: "Клуб",
  modules: ["club"], isPrimary: true, managerTelegramId: "777", aiModel: "", aiPromptExtra: "", joinCode: "",
});
bot.botInfo = { id: 1, is_bot: true, first_name: "Bot", username: "club_bot", can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false };

let seq = 1;
const from = (id: number) => ({ id, is_bot: false, first_name: `Человек${id}` });
const text = (t: string, userId = 42): Update => ({
  update_id: seq++,
  message: {
    message_id: seq, date: 1, from: from(userId), chat: { id: userId, type: "private" }, text: t,
    ...(t.startsWith("/") ? { entities: [{ type: "bot_command", offset: 0, length: t.split(" ")[0].length }] } : {}),
  },
} as Update);
const press = (data: string, userId = 42): Update => ({
  update_id: seq++,
  callback_query: {
    id: String(seq), chat_instance: "t", from: from(userId), data,
    message: { message_id: 5, date: 1, chat: { id: userId, type: "private" }, text: "Рассылка: приходите!" },
  },
} as Update);

const toUser = (id = 42) => calls.filter(c => c.method === "sendMessage" && String(c.payload.chat_id) === String(id));
const texts = (id = 42) => toUser(id).map(c => String(c.payload.text));
const callbacks = (id = 42) => toUser(id).flatMap(c =>
  ((c.payload.reply_markup as { inline_keyboard?: Array<Array<{ callback_data?: string }>> } | undefined)?.inline_keyboard ?? []).flat().map(b => b.callback_data ?? ""));

test("Бот клуба: кнопки рассылок и поиск резидентов", async t => {
  await prisma.bot.create({ data: { id: "club", modules: '["club"]', isPrimary: true, managerTelegramId: "777" } });
  await prisma.eventCategory.create({ data: { id: "cat", name: "Встречи" } });
  await prisma.event.create({ data: { id: "evt0000001", categoryId: "cat", title: "Бизнес-завтрак", description: "Утром", date: new Date(Date.now() + 86_400_000), isFree: true } });
  await prisma.user.create({ data: { id: "me", telegramId: "42", firstName: "Резидент", status: "active", source: "bot_start" } });
  await prisma.user.create({ data: { id: "log", telegramId: "43", firstName: "Пётр", lastName: "Логистов", username: "petr_log", status: "active", bizField: "Логистика", bizDescription: "Грузоперевозки по России", about: "Люблю дороги" } });
  await prisma.user.create({ data: { id: "gone", telegramId: "44", firstName: "Ушедший", status: "active", stage: "left", source: "bot_start" } });

  await t.test("«Записаться» из рассылки — карточка новым сообщением, текст рассылки не трогаем", async () => {
    calls.length = 0;
    await bot.handleUpdate(press("bev:evt0000001"));
    assert.equal(calls.filter(c => c.method === "editMessageText").length, 0, "правка затёрла бы рассылку");
    assert.ok(texts().some(s => s.includes("Бизнес-завтрак")));
    assert.ok(callbacks().includes("evreg:evt0000001"));
  });

  await t.test("действие из рассылки — как кнопка меню", async () => {
    calls.length = 0;
    await bot.handleUpdate(press("bm:events"));
    assert.ok(texts().some(s => s.includes("Ближайшие мероприятия")));
    assert.ok(callbacks().includes("ev:evt0000001"));
  });

  await t.test("ссылка из группы ?start=bm_events — сразу действие, без повторного приветствия", async () => {
    calls.length = 0;
    await bot.handleUpdate(text("/start bm_events"));
    assert.ok(texts().some(s => s.includes("Ближайшие мероприятия")));
    assert.ok(!texts().some(s => s.includes("Добро пожаловать")));
  });

  await t.test("ссылка ?start=ev_<id> — карточка мероприятия", async () => {
    calls.length = 0;
    await bot.handleUpdate(text("/start ev_evt0000001"));
    assert.ok(texts().some(s => s.includes("Бизнес-завтрак")));
    calls.length = 0;
    await bot.handleUpdate(text("/start ev_nosuchevent1"));
    assert.ok(texts().some(s => s.includes("не найдено")));
  });

  await t.test("резидент ищет: красивая карточка без контактов и кнопка «Познакомиться»", async () => {
    calls.length = 0;
    await bot.handleUpdate(text("🔎 Найти резидента"));
    assert.ok(texts().some(s => s.includes("Напишите, кто вам нужен")));
    calls.length = 0;
    await bot.handleUpdate(text("кто занимается логистикой"));
    const card = texts().find(s => s.includes("Пётр Логистов"));
    assert.ok(card, texts().join(" | "));
    assert.match(card!, /💼 Логистика/);
    assert.match(card!, /Чем поможет:<\/b> Возит грузы/);
    assert.doesNotMatch(card!, /petr_log|43/, "контакты в поиске не показываем");
    assert.ok(callbacks().includes("find:intro:log"));
    assert.ok(!callbacks().some(c => c.startsWith("find:card:")), "«Контакты» — только сотрудникам");
  });

  await t.test("«Познакомиться» — менеджеру уведомление, диалог ждёт ответа; повтор не дублирует", async () => {
    calls.length = 0;
    await bot.handleUpdate(press("find:intro:log"));
    const manager = toUser(777).map(c => String(c.payload.text));
    assert.equal(manager.length, 1);
    assert.match(manager[0], /просит познакомить[\s\S]*Резидент[\s\S]*Пётр Логистов[\s\S]*@petr_log/);
    assert.ok(texts().some(s => s.includes("Передал менеджеру")));
    const dialog = await prisma.dialog.findFirst({ where: { userId: "me" }, include: { messages: { orderBy: { createdAt: "desc" }, take: 1 } } });
    assert.equal(dialog?.status, "needs_manager", "диалог не ждёт менеджера");
    assert.match(dialog?.messages[0]?.text ?? "", /Хочу познакомиться: Пётр Логистов/);

    calls.length = 0;
    await bot.handleUpdate(press("find:intro:log"));
    assert.equal(toUser(777).length, 0, "второй запрос о том же человеке менеджеру не дублируем");
  });

  await t.test("вышедшему из клуба поиск недоступен, ИИ не зовём", async () => {
    const a0 = aiCalls;
    calls.length = 0;
    await bot.handleUpdate(text("/find логистика", 44));
    assert.ok(texts(44).some(s => s.includes("доступен участникам")));
    assert.equal(aiCalls, a0);
  });
});

test.after(async () => {
  globalThis.fetch = actualFetch;
  await prisma.$disconnect();
});
