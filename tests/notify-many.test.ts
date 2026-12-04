import test from "node:test";
import assert from "node:assert/strict";
import { Telegraf, Telegram } from "telegraf";
import { prisma } from "../src/lib/prisma";

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-notify-many-test[^/]*\.db$/);

const A = "8378476020", B = "895985611", BLOCKED = "111222333";
const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
const realCall = Telegram.prototype.callApi;
Telegram.prototype.callApi = (async (method: string, payload: Record<string, unknown>) => {
  calls.push({ method, payload });
  if (String(payload.chat_id) === BLOCKED) throw new Error("403: Forbidden: bot was blocked by the user");
  return method === "sendMessage" ? { message_id: 1 } : true;
}) as never;

test.after(async () => {
  Telegram.prototype.callApi = realCall;
  await prisma.$disconnect();
});

const cfg = { id: "club", token: "1:test", username: "club_bot", displayName: "Клуб", modules: ["club" as const], isPrimary: true, managerTelegramId: "", aiModel: "", aiPromptExtra: "", joinCode: "" };

test("список получателей: разбор, повторы и мусор отбрасываются", async () => {
  const { parseManagerIds, formatManagerIds } = await import("../src/lib/notify-manager");
  assert.deepEqual(parseManagerIds(`${A}, ${B};${A}  12 abc`), [A, B]);
  assert.deepEqual(parseManagerIds(""), []);
  assert.equal(formatManagerIds([A, B]), `${A}, ${B}`);
});

test("уведомление уходит каждому; кнопки работают у любого получателя; сбой у одного виден в панели", async () => {
  await prisma.bot.create({ data: { id: "club", displayName: "Клуб", username: "club_bot", modules: '["club"]', isPrimary: true, managerTelegramId: `${A}, ${B}` } });
  const { notifyManager } = await import("../src/bot/index");
  const { isBotManager } = await import("../src/lib/notify-manager");
  const bot = new Telegraf("1:test");

  assert.equal(await notifyManager(bot, cfg, "🧲 Новая заявка"), true);
  const to = calls.filter(c => c.method === "sendMessage").map(c => String(c.payload.chat_id));
  assert.deepEqual(to, [A, B], "оба получателя");
  assert.equal((await prisma.bot.findUniqueOrThrow({ where: { id: "club" } })).notifyError, "");

  assert.equal(await isBotManager("club", B), true);
  assert.equal(await isBotManager("club", Number(A)), true);
  assert.equal(await isBotManager("club", "999"), false);

  // Один заблокировал бота — второй всё равно получает, а в панели видно, у кого проблема
  await prisma.bot.update({ where: { id: "club" }, data: { managerTelegramId: `${BLOCKED}, ${B}` } });
  calls.length = 0;
  assert.equal(await notifyManager(bot, cfg, "📸 Чек"), true);
  assert.ok(calls.some(c => c.method === "sendMessage" && String(c.payload.chat_id) === B));
  const state = await prisma.bot.findUniqueOrThrow({ where: { id: "club" } });
  assert.match(state.notifyError, new RegExp(`${BLOCKED}: Менеджер заблокировал бота`));
});
