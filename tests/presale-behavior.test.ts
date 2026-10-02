import test from "node:test";
import assert from "node:assert/strict";
import { Telegraf, Telegram, Context, Markup } from "telegraf";
import type { Update } from "telegraf/types";
import { prisma } from "../src/lib/prisma";
import { registerPresale } from "../src/bot/presale";
import type { BotRuntime } from "../src/bot/types";
import { presaleMessage, presaleTransition } from "../src/bot/presale-messages";

assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-presale-test[^/]*\.db$/);
let seq = 100;
let failDelete = false;
let failSend = false;
const calls: { method: string; payload: Record<string, any>; id: number }[] = [];
Telegram.prototype.callApi = (async (method: string, payload: Record<string, any>) => {
  if (method === "deleteMessage" && failDelete) throw new Error("message can't be deleted");
  if (method === "sendMessage" && failSend) throw new Error("network");
  const id = seq++;
  calls.push({ method, payload, id });
  return { message_id: id, chat: { id: 42, type: "private" }, date: 1 };
}) as typeof Telegram.prototype.callApi;
const sent = () => calls.filter(c => c.method === "sendMessage" || c.method === "sendPhoto");
const deleted = () => calls.filter(c => c.method === "deleteMessage").map(c => c.payload.message_id);
const ctx = () => new Context({ update_id: seq++, message: { message_id: 99999, date: 1, text: "/start", chat: { id: 42, type: "private" }, from: { id: 42, is_bot: false, first_name: "Test" } } } as Update, new Telegram("123:test"), { id: 1, is_bot: true, first_name: "Test", username: "test", can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false });

function setup() {
  const bot = new Telegraf("123:test");
  bot.botInfo = { id: 1, is_bot: true, first_name: "Test", username: "test", can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false };
  const api = registerPresale({ bot, cfg: { id: "behavior" }, notifyManager: async () => {} } as unknown as BotRuntime, {
    findOrCreateLead: async () => (await prisma.lead.findUniqueOrThrow({ where: { id: "behavior-lead" } })),
    esc: s => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;"), ack: async () => {}, leadName: l => l.firstName,
    phoneKeyboard: Markup.keyboard([[Markup.button.contactRequest("Телефон")]]).resize(),
  });
  async function press(data: string) {
    await bot.handleUpdate({ update_id: seq++, callback_query: { id: String(seq), chat_instance: "test", from: { id: 42, is_bot: false, first_name: "Test" }, data, message: { message_id: sent().at(-1)?.id ?? 1, date: 1, chat: { id: 42, type: "private" }, text: "Test" } } } as Update);
  }
  return { ...api, press };
}

test("Переключатели presale и стрелки людей", async t => {
  await prisma.lead.create({ data: { id: "behavior-lead", botId: "behavior", telegramId: "42", firstName: "Test" } });
  for (const [id, kind, order] of [["intro", "message", 1], ["people", "people", 2], ["done", "message", 3]] as const) {
    await prisma.presaleScreen.create({ data: { id, botId: "behavior", key: id, title: id, kind, text: id, buttonLabel: "Дальше", order } });
  }
  for (let i = 0; i < 3; i++) await prisma.presalePerson.create({ data: { botId: "behavior", name: `Person ${i}`, order: i } });
  let api = setup();
  const lead = await prisma.lead.findUniqueOrThrow({ where: { id: "behavior-lead" } });

  await t.test("по умолчанию включено: новая страница удаляет старую, не команду пользователя", async () => {
    await api.start(ctx(), lead, null);
    const old = sent().at(-1)!.id;
    calls.length = 0;
    await api.press("ps:go:people");
    assert.deepEqual(deleted(), [old]);
    assert.equal(sent().length, 1);
    assert.match(sent()[0].payload.text, /Person 0/);
    assert.doesNotMatch(sent()[0].payload.text, /Person 1/);
    assert.ok(sent()[0].payload.reply_markup.inline_keyboard.flat().some((b: any) => b.callback_data === "ps:person:people:1"));
  });
  await t.test("стрелка меняет карточку и сохраняет кнопку следующего блока", async () => {
    const old = sent().at(-1)!.id; calls.length = 0;
    await api.press("ps:person:people:1");
    assert.deepEqual(deleted(), [old]);
    assert.match(sent()[0].payload.text, /2 \/ 3/);
    assert.match(sent()[0].payload.text, /Person 1/);
    const buttons = sent()[0].payload.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data);
    assert.ok(buttons.includes("ps:person:people:0") && buttons.includes("ps:person:people:2") && buttons.includes("ps:go:done"));
  });
  await t.test("выключение удаления применяется без перезапуска, стрелки продолжают заменять карточку", async () => {
    await prisma.presaleSettings.create({ data: { botId: "behavior", replacePrevious: false } });
    calls.length = 0; await api.press("ps:person:people:2");
    assert.equal(deleted().length, 1);
    calls.length = 0; await api.press("ps:go:done");
    assert.equal(deleted().length, 0);
    calls.length = 0; await api.press("ps:person:people:0");
    assert.equal(sent().length, 0, "устаревшие стрелки не возвращают в воронку");
  });
  await t.test("выключенные стрелки отправляют все карточки; включение удаления и перезапуск сохраняют IDs", async () => {
    await prisma.presaleSettings.update({ where: { botId: "behavior" }, data: { peopleCarousel: false, replacePrevious: true } });
    calls.length = 0; await api.press("ps:go:people");
    assert.equal(sent().length, 5);
    const ids = sent().map(c => c.id);
    api = setup(); calls.length = 0; await api.press("ps:go:done");
    assert.deepEqual(deleted(), ids);
  });
  await t.test("ошибка удаления не блокирует новый экран", async () => {
    failDelete = true; calls.length = 0; await api.press("ps:go:people"); failDelete = false;
    assert.equal(sent().length, 5);
  });
  await t.test("ошибка отправки не удаляет предыдущий экран", async () => {
    failSend = true; calls.length = 0;
    await assert.rejects(presaleTransition(ctx(), "behavior", async () => { await presaleMessage(ctx().reply("Test")); }));
    failSend = false; assert.equal(deleted().length, 0);
  });
  await t.test("очередь одновременных переходов сохраняет только последний экран", async () => {
    calls.length = 0;
    await Promise.all([1, 2].map(n => presaleTransition(ctx(), "behavior", async () => { await presaleMessage(ctx().reply(String(n))); })));
    const messages = sent();
    assert.ok(deleted().includes(messages[0].id));
    const state = await prisma.presaleChatState.findUniqueOrThrow({ where: { botId_chatId: { botId: "behavior", chatId: "42" } } });
    assert.deepEqual(JSON.parse(state.messageIds), [messages[1].id]);
  });
  await prisma.$disconnect();
});
