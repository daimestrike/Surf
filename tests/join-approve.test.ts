import test from "node:test";
import assert from "node:assert/strict";
import { Telegram } from "telegraf";
import type { Update } from "telegraf/types";
import { prisma } from "../src/lib/prisma";
import { createBot } from "../src/bot";
import type { BotConfig } from "../src/bot/types";

/**
 * Решение по заявке на доступ кнопкой в Telegram.
 *
 * Раньше менеджеру приходило уведомление, а впускать человека он шёл в панель —
 * заявка ждала, пока он окажется за компьютером. Теперь решение принимается
 * прямо в переписке.
 *
 * Отдельно проверяем, что кнопку не может нажать посторонний: ценой ошибки был
 * бы чужой доступ в закрытый клуб.
 */

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-join-test[^/]*\.db$/);

const calls: { method: string; payload: Record<string, unknown> }[] = [];
// Сеть Telegram подменена: тест никогда не пишет реальным людям.
Telegram.prototype.callApi = (async (method: string, payload: Record<string, unknown>) => {
  calls.push({ method, payload });
  return { message_id: 55, chat: { id: 1, type: "private" }, date: 1, ok: true };
}) as typeof Telegram.prototype.callApi;

const BOT = "club";
const MANAGER = "900";
const STRANGER = 111;

const config: BotConfig = {
  id: BOT, token: "123:test", username: "club_bot", displayName: "Клуб",
  modules: ["club"], isPrimary: true, managerTelegramId: MANAGER,
  aiModel: "", aiPromptExtra: "", joinCode: "",
};

let seq = 1;
function press(fromId: number, data: string, chatId = Number(MANAGER)): Update {
  return {
    update_id: seq++,
    callback_query: {
      id: String(seq), chat_instance: "t",
      from: { id: fromId, is_bot: false, first_name: "Кто-то" },
      data,
      message: {
        message_id: 55, date: 1,
        chat: { id: chatId, type: "private" },
        text: "🙋 Заявка на доступ\n\n👤 Новичок",
      },
    },
  } as unknown as Update;
}

/**
 * Сообщение человеку «доступ открыт» уходит не через Telegraf, а через
 * lib/tg-send: сначала мост в процессе бота, при неудаче — прямой запрос.
 * Подменяем fetch, иначе тест полез бы в настоящую сеть.
 */
const sent: Array<{ chatId: string; text: string; markup?: { inline_keyboard?: Array<Array<{ callback_data?: string }>> } }> = [];
globalThis.fetch = (async (url: unknown, init?: { body?: string }) => {
  const body = JSON.parse(String(init?.body ?? "{}"));
  sent.push({ chatId: String(body.chatId ?? body.chat_id ?? ""), text: String(body.text ?? ""), markup: body.replyMarkup ?? body.reply_markup });
  return { ok: true, json: async () => ({ ok: true }) };
}) as unknown as typeof fetch;

const answers = () =>
  calls.filter(c => c.method === "answerCallbackQuery").map(c => String((c.payload as { text?: unknown }).text ?? ""));

test("Заявка на доступ решается кнопкой в Telegram", async t => {
  await prisma.bot.create({
    data: { id: BOT, modules: JSON.stringify(["club"]), isPrimary: true, managerTelegramId: MANAGER, username: "club_bot" },
  });

  const bot = createBot(config);
  bot.botInfo = { id: 1, is_bot: true, first_name: "Club", username: "club_bot", can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false };

  const newRequest = (telegramId: string, phone?: string) =>
    prisma.joinRequest.create({
      data: { telegramId, firstName: "Новичок", status: "new", ...(phone ? { phone } : {}) },
    });

  await t.test("посторонний нажать не может", async () => {
    const req = await newRequest("501");
    calls.length = 0;
    await bot.handleUpdate(press(STRANGER, `jr:ok:${req.id}`));

    assert.match(answers().join(""), /менеджер/i);
    assert.equal((await prisma.joinRequest.findUnique({ where: { id: req.id } }))?.status, "new");
    assert.equal(await prisma.user.count({ where: { telegramId: "501" } }), 0, "посторонний впустил человека");
  });

  await t.test("менеджер впускает — создаётся резидент и человек узнаёт об этом", async () => {
    const req = await newRequest("502");
    calls.length = 0;
    await bot.handleUpdate(press(Number(MANAGER), `jr:ok:${req.id}`));

    assert.equal((await prisma.joinRequest.findUnique({ where: { id: req.id } }))?.status, "approved");
    const user = await prisma.user.findUnique({ where: { telegramId: "502" } });
    assert.equal(user?.firstName, "Новичок");
    assert.equal(user?.status, "active");

    // Человеку ушло «доступ открыт», а не только менеджеру
    const toUser = sent.filter(m => m.chatId === "502");
    assert.equal(toUser.length, 1, "человек не узнал, что его впустили");
    assert.match(toUser[0].text, /Доступ открыт/);
    // И кнопка, которая запускает бота: без неё человек не видел меню
    assert.equal(toUser[0].markup?.inline_keyboard?.[0]?.[0]?.callback_data, "club:start", "нет кнопки «Запустить бота»");
  });

  await t.test("кнопка «Запустить бота» открывает приветствие с меню", async () => {
    // Человек 502 впущен в предыдущем шаге — нажимает кнопку у себя в личке
    calls.length = 0;
    await bot.handleUpdate(press(502, "club:start", 502));

    const greeting = calls.find(c => c.method === "sendMessage" && String(c.payload.chat_id) === "502");
    assert.ok(greeting, "бот не поприветствовал человека");
    assert.match(String(greeting.payload.text), /Добро пожаловать/);
    const markup = greeting.payload.reply_markup as { keyboard?: unknown[] } | undefined;
    assert.ok(markup?.keyboard?.length, "меню клуба не показано");
    assert.ok(calls.some(c => c.method === "editMessageReplyMarkup"), "кнопка осталась — её можно нажать второй раз");
    assert.equal((await prisma.user.findUnique({ where: { telegramId: "502" } }))?.source, "bot_start");
  });

  await t.test("итог дописывается в сообщение, кнопки убираются", async () => {
    const req = await newRequest("503");
    calls.length = 0;
    await bot.handleUpdate(press(Number(MANAGER), `jr:ok:${req.id}`));

    const edits = calls.filter(c => c.method === "editMessageText");
    assert.equal(edits.length, 1, "сообщение не обновилось");
    const payload = edits[0].payload as { text?: unknown; reply_markup?: unknown };
    assert.match(String(payload.text), /Впустили/);
    assert.ok(!payload.reply_markup, "кнопки остались после решения");
  });

  await t.test("повторное нажатие ничего не ломает", async () => {
    const req = await newRequest("504");
    await bot.handleUpdate(press(Number(MANAGER), `jr:ok:${req.id}`));
    calls.length = 0;
    await bot.handleUpdate(press(Number(MANAGER), `jr:ok:${req.id}`));

    assert.match(answers().join(""), /Уже впустили/);
    assert.equal(await prisma.user.count({ where: { telegramId: "504" } }), 1, "создалась вторая карточка");
  });

  await t.test("отклонение закрывает заявку и резидента не создаёт", async () => {
    const req = await newRequest("505");
    calls.length = 0;
    await bot.handleUpdate(press(Number(MANAGER), `jr:no:${req.id}`));

    assert.equal((await prisma.joinRequest.findUnique({ where: { id: req.id } }))?.status, "rejected");
    assert.equal(await prisma.user.count({ where: { telegramId: "505" } }), 0);
    assert.match(String((calls.find(c => c.method === "editMessageText")?.payload as { text?: unknown })?.text), /Отклонили/);
  });

  await t.test("заведённая карточка заполняется, а не дублируется", async () => {
    // Менеджер завёл человека по списку клуба: имя и телефон есть, Telegram ID нет
    await prisma.user.create({
      data: { firstName: "Мария", lastName: "Иванова", phone: "+7 918 111-22-33", phoneDigits: "79181112233" },
    });
    const req = await newRequest("506", "+7 918 111-22-33");
    calls.length = 0;
    await bot.handleUpdate(press(Number(MANAGER), `jr:ok:${req.id}`));

    assert.equal(await prisma.user.count({ where: { phoneDigits: "79181112233" } }), 1, "человек задвоился");
    const user = await prisma.user.findUnique({ where: { telegramId: "506" } });
    assert.equal(user?.firstName, "Мария", "имя из карточки затёрлось ником из Telegram");
    assert.match(String((calls.find(c => c.method === "editMessageText")?.payload as { text?: unknown })?.text), /заведённую карточку/);
  });
});
