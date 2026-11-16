import test from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { Telegram } from "telegraf";
import type { Update } from "telegraf/types";
import { prisma } from "../src/lib/prisma";
import { registerForEvent, changeRegistrationStatus, withEventSeats, ensureEventSeats, RegistrationError } from "../src/lib/event-registration";
import { createBot } from "../src/bot";

assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-event-test[^/]*\.db$/);
const calls: { method: string; payload: Record<string, unknown> }[] = [];
Telegram.prototype.callApi = (async (method: string, payload: Record<string, unknown>) => {
  calls.push({ method, payload });
  return { message_id: 1, chat: { id: 42, type: "private" }, date: 1 };
}) as typeof Telegram.prototype.callApi;

let responseAction = "none";
let responseEvent = "";
let capturedPrompt = "";
const actualFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  assert.match(String(url), /^https:\/\/agent\.timeweb\.cloud\//, "unexpected external request");
  const body = JSON.parse(String(init?.body));
  capturedPrompt = body.messages[0].content;
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
    reply: "AI заявил, что записал", action: responseAction, params: { eventId: responseEvent }, needsManager: false,
  }) } }] }));
};

const bot = createBot({ id: "test-club", token: "123:test", username: "club_bot", displayName: "Тест",
  modules: ["club"], isPrimary: true, managerTelegramId: "", aiModel: "", aiPromptExtra: "OLD_CONFIG", joinCode: "" });
bot.botInfo = { id: 1, is_bot: true, first_name: "Bot", username: "club_bot", can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false };
let seq = 1;
const textUpdate = (text: string, group = false): Update => ({ update_id: seq++, message: {
  message_id: seq, date: 1, from: { id: 42, is_bot: false, first_name: "Тест" },
  chat: { id: group ? -10042 : 42, type: group ? "supergroup" : "private" }, text,
} } as Update);
const buttonUpdate = (eventId: string): Update => ({ update_id: seq++, callback_query: {
  id: String(seq), chat_instance: "test", from: { id: 42, is_bot: false, first_name: "Тест" }, data: `evreg:${eventId}`,
  message: { message_id: 1, date: 1, chat: { id: 42, type: "private" }, text: "Мероприятие" },
} } as Update);
const userTexts = () => calls.filter(c => ["sendMessage", "editMessageText"].includes(c.method)).map(c => String(c.payload.text));

const other = new PrismaClient();
async function event(id: string, isFree = true, maxParticipants = 0) {
  return prisma.event.create({ data: { id, categoryId: "test-category", title: id, description: "Тест",
    date: new Date(Date.now() + 86400_000), isFree, maxParticipants } });
}

test("Запись, места и обновление AI-инструкций", async t => {
  await prisma.bot.create({ data: { id: "test-club", modules: '["club"]', isPrimary: true, aiPromptExtra: "PROMPT_V1" } });
  await prisma.eventCategory.create({ data: { id: "test-category", name: "Тест" } });
  for (let i = 0; i < 8; i++) await prisma.user.create({ data: { id: `u${i}`, telegramId: String(42 + i), firstName: "Тест", status: "active" } });

  await t.test("бесплатное без реквизитов записывается кнопкой; повтор не создаёт дубль", async () => {
    await event("free-button"); calls.length = 0;
    await bot.handleUpdate(buttonUpdate("free-button"));
    await bot.handleUpdate(buttonUpdate("free-button"));
    const rows = await prisma.eventRegistration.findMany({ where: { eventId: "free-button" } });
    assert.equal(rows.length, 1); assert.equal(rows[0].status, "paid");
    assert.ok(userTexts().some(s => s.includes("Вы уже записаны")));
  });
  await t.test("бесплатное через AI действительно сохраняется", async () => {
    await event("free-ai"); responseAction = "register_event"; responseEvent = "free-ai"; calls.length = 0;
    await bot.handleUpdate(textUpdate("Запиши меня"));
    assert.equal((await prisma.eventRegistration.findUnique({ where: { userId_eventId: { userId: "u0", eventId: "free-ai" } } }))?.status, "paid");
    assert.ok(userTexts().some(s => s.includes("Вы записаны")));
    assert.ok(userTexts().every(s => !s.includes("AI заявил")));
  });
  await t.test("AI не сбрасывает paid и не предлагает повторную оплату", async () => {
    await event("paid-ai", false);
    await prisma.event.update({ where: { id: "paid-ai" }, data: { paymentLink: "https://example.com/pay" } });
    await prisma.eventRegistration.create({ data: { userId: "u0", eventId: "paid-ai", status: "paid", proofFileId: "proof" } });
    responseEvent = "paid-ai"; calls.length = 0; await bot.handleUpdate(textUpdate("Запиши меня ещё раз"));
    const reg = await prisma.eventRegistration.findUnique({ where: { userId_eventId: { userId: "u0", eventId: "paid-ai" } } });
    assert.equal(reg?.status, "paid"); assert.equal(reg?.proofFileId, "proof");
    assert.ok(userTexts().some(s => s.includes("Вы уже записаны")));
    assert.ok(!JSON.stringify(calls).includes("https://example.com/pay"));
  });
  await t.test("платное без реквизитов создаёт pending, не подтверждённое участие", async () => {
    await event("no-payment", false); responseEvent = "no-payment"; calls.length = 0;
    await bot.handleUpdate(textUpdate("Запиши меня"));
    assert.equal((await prisma.eventRegistration.findUnique({ where: { userId_eventId: { userId: "u0", eventId: "no-payment" } } }))?.status, "pending");
    assert.ok(userTexts().some(s => s.includes("Менеджер подтвердит")));
    await prisma.dialog.updateMany({ where: { userId: "u0" }, data: { status: "bot" } });
  });
  await t.test("гости учитываются, а AI не сообщает об успехе на полном мероприятии", async () => {
    await event("full", true, 1); await prisma.eventGuest.create({ data: { eventId: "full", firstName: "Гость", status: "paid" } });
    responseEvent = "full"; calls.length = 0; await bot.handleUpdate(textUpdate("Запиши меня"));
    assert.equal(await prisma.eventRegistration.count({ where: { eventId: "full" } }), 0);
    assert.ok(userTexts().some(s => s.includes("Мест не хватит")));
  });
  await t.test("одно слово с названием мероприятия — не записываем, а спрашиваем кнопкой", async () => {
    await event("session"); responseAction = "register_event"; responseEvent = "session"; calls.length = 0;
    await bot.handleUpdate(textUpdate("сессия"));
    assert.equal(await prisma.eventRegistration.count({ where: { eventId: "session" } }), 0);
    const ask = calls.find(c => c.method === "sendMessage" && String(c.payload.text).includes("Записать вас на «session»"));
    assert.ok(ask, userTexts().join(" | "));
    assert.match(JSON.stringify(ask!.payload.reply_markup), /evreg:session/);
    assert.match(capturedPrompt, /О чём: Тест/);
    // Согласие на вопрос бота — уже просьба: записываем
    calls.length = 0;
    await bot.handleUpdate(textUpdate("Да"));
    assert.equal((await prisma.eventRegistration.findUnique({ where: { userId_eventId: { userId: "u0", eventId: "session" } } }))?.status, "paid");
  });
  await t.test("два соединения не могут занять одно последнее место", async () => {
    await event("race", true, 1);
    const results = await Promise.allSettled([registerForEvent("u1", "race"), registerForEvent("u2", "race", other)]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    const failed = results.find(r => r.status === "rejected") as PromiseRejectedResult;
    assert.ok(failed.reason instanceof RegistrationError, String(failed.reason));
    assert.equal(await prisma.eventRegistration.count({ where: { eventId: "race", status: "paid" } }), 1);
  });
  await t.test("менеджер и бот одновременно подтверждают не больше одного места", async () => {
    await event("confirm-race", true, 1);
    const pending = await prisma.eventRegistration.create({ data: { userId: "u3", eventId: "confirm-race", status: "pending" } });
    const results = await Promise.allSettled([changeRegistrationStatus(pending.id, "paid"), registerForEvent("u4", "confirm-race", other)]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    assert.equal(await prisma.eventRegistration.count({ where: { eventId: "confirm-race", status: "paid" } }), 1);
  });
  await t.test("пакетная запись целиком откатывается, если мест не хватает", async () => {
    await event("batch", true, 1);
    await assert.rejects(withEventSeats("batch", async (tx, ev) => {
      await ensureEventSeats(tx, ev, 2);
      await tx.eventRegistration.createMany({ data: ["u5", "u6"].map(userId => ({ userId, eventId: ev.id, status: "paid" })) });
    }), RegistrationError);
    assert.equal(await prisma.eventRegistration.count({ where: { eventId: "batch" } }), 0);
  });
  await t.test("подтверждённая запись сохраняется и при заполненном лимите", async () => {
    const first = await prisma.eventRegistration.findFirstOrThrow({ where: { eventId: "race", status: "paid" } });
    const repeat = await registerForEvent(first.userId, "race");
    assert.equal(repeat.changed, false); assert.equal(repeat.registration.status, "paid");
  });
  await t.test("лимит 0 разрешает несколько записей, rejected можно записать заново", async () => {
    await event("unlimited");
    await prisma.eventRegistration.create({ data: { userId: "u5", eventId: "unlimited", status: "rejected" } });
    assert.equal((await registerForEvent("u5", "unlimited")).registration.status, "paid");
    assert.equal((await registerForEvent("u6", "unlimited")).registration.status, "paid");
  });
  await t.test("новый промпт применяется в личке и группе без пересоздания бота", async () => {
    responseAction = "none";
    await bot.handleUpdate(textUpdate("Привет")); assert.ok(capturedPrompt.includes("PROMPT_V1"));
    await prisma.bot.update({ where: { id: "test-club" }, data: { aiPromptExtra: "PROMPT_V2" } });
    await bot.handleUpdate(textUpdate("Привет ещё раз")); assert.ok(capturedPrompt.includes("PROMPT_V2")); assert.ok(!capturedPrompt.includes("PROMPT_V1"));
    await bot.handleUpdate(textUpdate("@club_bot Привет", true)); assert.ok(capturedPrompt.includes("PROMPT_V2"));
  });
});

test.after(async () => { globalThis.fetch = actualFetch; await other.$disconnect(); await prisma.$disconnect(); });
