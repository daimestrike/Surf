import test from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { handleSharedPhone, handleStartCode, handleKnownUsername, saveKnownPhone } from "../src/bot/onboarding";

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-onboarding-dup-test[^/]*\.db$/);

test.after(async () => { await prisma.$disconnect(); });

const from = (id: number, username?: string) => ({ id, is_bot: false, first_name: "Сергей", last_name: "Анточий", username }) as never;

test("привязан по заявке, делится телефоном — номер сохраняется, вторая карточка — как дубль, без падения", async () => {
  // Как на проде: карточка из таблицы (телефон, без Telegram) и из заявки (Telegram, без телефона)
  const table = await prisma.user.create({ data: { firstName: "Сергей", lastName: "Анточий", phone: "+7 918 942-55-13", phoneDigits: "79189425513", source: "excel", inviteCode: "inv-1" } });
  const bot = await prisma.user.create({ data: { firstName: "Сергей", lastName: "Анточий", telegramId: "1368541169", source: "bot_request" } });

  const r = await saveKnownPhone(bot.id, "79189425513");
  assert.equal(r.duplicate?.id, table.id);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: bot.id } })).phoneDigits, "79189425513");
  // Карточку из таблицы не трогаем — склеивает менеджер
  const untouched = await prisma.user.findUniqueOrThrow({ where: { id: table.id } });
  assert.deepEqual([untouched.telegramId, untouched.inviteCode], [null, "inv-1"]);

  // Тот же путь через поиск по телефону (если бы карточку бота не нашли заранее) — тоже не падает
  const viaPhone = await handleSharedPhone(from(1368541169), "+7 918 942 55 13");
  assert.equal(viaPhone.kind, "duplicate");
  assert.equal(viaPhone.userId, bot.id);
  assert.equal(viaPhone.duplicate?.id, table.id);
});

test("ссылка-приглашение и ник: Telegram уже занят — дубль вместо ошибки", async () => {
  const owner = await prisma.user.create({ data: { firstName: "Анна", telegramId: "500" } });
  const invited = await prisma.user.create({ data: { firstName: "Анна", lastName: "Иванова", inviteCode: "inv-anna" } });
  const r = await handleStartCode(from(500), "inv-anna", "club");
  assert.deepEqual([r.kind, r.userId, r.duplicate?.id], ["duplicate", owner.id, invited.id]);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: invited.id } })).inviteCode, "inv-anna");

  await prisma.user.create({ data: { firstName: "Анна", username: "anna_iv" } });
  const byNick = await handleKnownUsername(from(500, "anna_iv"));
  assert.equal(byNick.kind, "duplicate");
});

test("обычная привязка по телефону работает как раньше", async () => {
  const card = await prisma.user.create({ data: { firstName: "Олег", phone: "8 900 111-22-33", phoneDigits: "79001112233", inviteCode: "inv-oleg" } });
  const r = await handleSharedPhone(from(777), "+79001112233");
  assert.deepEqual([r.kind, r.userId], ["bound", card.id]);
  const after = await prisma.user.findUniqueOrThrow({ where: { id: card.id } });
  assert.deepEqual([after.telegramId, after.inviteCode, after.phone], ["777", null, "8 900 111-22-33"]);
});

test("ошибка в одном сообщении не роняет бота и не пишет в группу", async () => {
  const { createBot } = await import("../src/bot/index");
  const bot = createBot({ id: "b", token: "1:test", username: "test_bot", displayName: "Тест", modules: [], isPrimary: true, managerTelegramId: "", aiModel: "", aiPromptExtra: "", joinCode: "" });
  bot.botInfo = { id: 1, is_bot: true, first_name: "Тест", username: "test_bot" } as never;
  const sent: string[] = [];
  // Telegraf создаёт клиента на каждое сообщение — подменяем отправку у класса
  const { Telegram } = await import("telegraf");
  const realCall = Telegram.prototype.callApi;
  Telegram.prototype.callApi = (async (method: string) => { sent.push(method); return true; }) as never;
  test.after(() => { Telegram.prototype.callApi = realCall; });
  bot.use(() => { throw new Error("сбой обработчика"); });
  const errors: unknown[] = [];
  const original = console.error;
  console.error = (...a: unknown[]) => { errors.push(a); };
  try {
    const msg = (chat: object) => ({ update_id: 1, message: { message_id: 1, date: 0, text: "привет", from: { id: 9, is_bot: false, first_name: "Иван" }, chat } });
    // Раньше это исключение выходило из цикла опроса и останавливало бота
    await bot.handleUpdate(msg({ id: -100, type: "supergroup", title: "Клуб" }) as never);
    assert.deepEqual(sent, [], "в группу бот ничего не пишет");
    await bot.handleUpdate(msg({ id: 9, type: "private", first_name: "Иван" }) as never);
    assert.deepEqual(sent, ["sendMessage"], "в личке — короткое извинение");
  } finally { console.error = original; }
  assert.equal(errors.length, 2);
});
