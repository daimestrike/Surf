import test from "node:test";
import assert from "node:assert/strict";
import { Telegram } from "telegraf";
import { prisma } from "../src/lib/prisma";

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-renewals-test[^/]*\.db$/);

const MANAGER = 5151;
const DAY = 86_400_000;
type Payload = Record<string, unknown>;
const calls: Array<{ method: string; payload: Payload }> = [];
const realCall = Telegram.prototype.callApi;
Telegram.prototype.callApi = (async (method: string, payload: Payload) => {
  calls.push({ method, payload });
  return method === "sendMessage" ? { message_id: 77 } : true;
}) as never;

test.after(async () => {
  Telegram.prototype.callApi = realCall;
  await prisma.$disconnect();
});

type Kb = Array<Array<{ text: string; callback_data: string }>>;
let update = 1;
const last = (method: string) => [...calls].reverse().find(c => c.method === method)?.payload;
const answers = () => calls.filter(c => c.method === "answerCallbackQuery").map(c => c.payload.text);

test("продления из сводки: напомнить с проверкой текста, продлить по тарифу и на месяцы, без двойного продления", async () => {
  await prisma.bot.create({ data: { id: "club", displayName: "Клуб", username: "club_bot", modules: '["club"]', isPrimary: true, managerTelegramId: String(MANAGER) } });
  const tariff = await prisma.tariff.create({ data: { title: "Годовой", price: 120000, period: "за год", months: 12 } });
  const now = Date.now();
  const soonUntil = new Date(now + 5 * DAY);
  const a = await prisma.user.create({ data: { firstName: "Анна", lastName: "Ковалёва", telegramId: "701", status: "active", paidUntil: soonUntil, tariffId: tariff.id } });
  const b = await prisma.user.create({ data: { firstName: "Борис", telegramId: "702", status: "active", paidUntil: new Date(now - 10 * DAY) } });
  const c = await prisma.user.create({ data: { firstName: "Давний", status: "active", paidUntil: new Date(now - 90 * DAY) } });
  await prisma.user.create({ data: { firstName: "Сотрудник", isStaff: true, status: "active", paidUntil: new Date(now + DAY) } });
  const noTg = await prisma.user.create({ data: { firstName: "Без", lastName: "Телеграма", status: "active", paidUntil: new Date(now + 2 * DAY) } });

  // ── Сводка: кнопки только тем, кого реально продлевают ──
  const { buildMembershipDigestWithActions } = await import("../src/lib/membership-digest");
  const { renewalKeyboard, reminderText } = await import("../src/bot/renewals");
  const digest = (await buildMembershipDigestWithActions())!;
  assert.match(digest.text, /Давний/, "давно просроченный — в списке");
  assert.deepEqual(digest.actions.map(x => x.id), [b.id, noTg.id, a.id], "кнопки: недавно просроченный, потом истекающие по дате; давний и сотрудник — без кнопок");
  assert.ok(!digest.actions.some(x => x.id === c.id));
  const kb = renewalKeyboard(digest.actions)!.inline_keyboard as Kb;
  assert.deepEqual(kb[2].map(x => x.text), ["🔔 Анна К.", "✅ Продлено"]);
  assert.match(digest.text, /Кнопки ниже/);

  // ── Бот клуба. Менеджера нет среди резидентов: нажатия не должны уйти в «незнакомца» ──
  const { createBot } = await import("../src/bot/index");
  const bot = createBot({ id: "club", token: "1:test", username: "club_bot", displayName: "Клуб", modules: ["club" as const], isPrimary: true, managerTelegramId: String(MANAGER), aiModel: "", aiPromptExtra: "", joinCode: "" });
  bot.botInfo = { id: 2, is_bot: true, first_name: "Клуб", username: "club_bot" } as never;

  let keyboard: Kb = kb;
  const press = async (data: string, fromId = MANAGER, markup: Kb = keyboard, messageId = 500) => {
    await bot.handleUpdate({
      update_id: update++,
      callback_query: {
        id: String(update), chat_instance: "x", data,
        from: { id: fromId, is_bot: false, first_name: "Менеджер" },
        message: { message_id: messageId, date: 0, chat: { id: fromId, type: "private", first_name: "Менеджер" }, text: "🗓 Продления членства", reply_markup: { inline_keyboard: markup } },
      },
    } as never);
    const edited = [...calls].reverse().find(x => x.method === "editMessageReplyMarkup" && x.payload.message_id === messageId);
    if (edited && messageId === 500) keyboard = (edited.payload.reply_markup as { inline_keyboard: Kb }).inline_keyboard;
  };
  const rowOf = (id: string) => keyboard.find(r => r.some(x => x.callback_data.includes(id)))!;

  // Чужой не может
  await press(`rn:r:${a.id}`, 999);
  assert.equal(answers().at(-1), "Это решение принимает менеджер");
  assert.equal(calls.filter(x => x.method === "sendMessage").length, 0);

  // 🔔 — менеджеру показывают текст, резиденту пока ничего
  calls.length = 0;
  await press(`rn:r:${a.id}`);
  const preview = last("sendMessage")!;
  assert.equal(String(preview.chat_id), String(MANAGER));
  assert.match(String(preview.text), /Напоминание: Анна Ковалёва[\s\S]*Анна, добрый день! Ваше членство в клубе «Квантум» действует до/);
  assert.ok(!calls.some(x => x.method === "sendMessage" && String(x.payload.chat_id) === "701"), "резиденту — только после «Отправить»");
  assert.equal(reminderText("Борис", new Date(now - 10 * DAY)).startsWith("Борис, добрый день! Членство в клубе «Квантум» закончилось"), true);

  // «Отправить» — уходит резиденту, попадает в «Диалоги», строка в сводке отмечается
  calls.length = 0;
  await press(`rn:rs:${a.id}`, MANAGER, [[{ text: "📤 Отправить", callback_data: `rn:rs:${a.id}` }]], 77);
  const toResident = calls.find(x => x.method === "sendMessage" && String(x.payload.chat_id) === "701")!;
  assert.match(String(toResident.payload.text), /^👤 <b>Менеджер:<\/b>\n\nАнна, добрый день!/);
  const msg = await prisma.dialogMessage.findFirstOrThrow({ where: { dialog: { userId: a.id } } });
  assert.equal(msg.fromAdmin, true);
  const digestEdit = calls.find(x => x.method === "editMessageReplyMarkup" && x.payload.message_id === 500)!;
  keyboard = (digestEdit.payload.reply_markup as { inline_keyboard: Kb }).inline_keyboard;
  assert.equal(rowOf(a.id)[0].text, "🔔 Анна К. — напомнили");
  assert.equal(rowOf(a.id)[1].callback_data, `rn:p:${a.id}`, "продление ещё можно отметить");

  // ✅ по тарифу: спросить → подтвердить → срок +12 месяцев от текущего конца, платёж по цене тарифа
  await press(`rn:p:${a.id}`);
  assert.match(rowOf(a.id)[0].text, /^✅ «Годовой» до \d\d\.\d\d\.\d{4}$/);
  const confirm = rowOf(a.id)[0].callback_data;
  await press(confirm);
  const aAfter = await prisma.user.findUniqueOrThrow({ where: { id: a.id } });
  const expected = new Date(soonUntil); expected.setMonth(expected.getMonth() + 12);
  assert.ok(Math.abs(aAfter.paidUntil!.getTime() - expected.getTime()) < 2 * DAY, "12 месяцев от конца текущего периода");
  const log = await prisma.membershipLog.findFirstOrThrow({ where: { userId: a.id } });
  assert.deepEqual([log.months, log.amount, log.tariffId], [12, 120000, tariff.id]);
  assert.match(log.adminName, /Менеджер \(Telegram\)/);
  assert.match(rowOf(a.id)[0].text, /^✅ Анна К\. — до /);
  assert.equal(rowOf(a.id)[0].callback_data, `rn:noop:${a.id}`);

  // Повторное подтверждение (старая кнопка) — не продлевает второй раз
  await press(confirm);
  assert.match(String(answers().at(-1)), /Срок уже изменили/);
  assert.equal(await prisma.membershipLog.count({ where: { userId: a.id } }), 1);

  // ✅ без тарифа: на выбор месяцы; «✖️» возвращает строку
  await press(`rn:p:${b.id}`);
  assert.deepEqual(rowOf(b.id).map(x => x.text), ["1 мес", "3 мес", "6 мес", "12 мес", "✖️"]);
  await press(`rn:px:${b.id}`);
  assert.deepEqual(rowOf(b.id).map(x => x.text), ["🔔 Борис", "✅ Продлено"]);
  await press(`rn:p:${b.id}`);
  await press(rowOf(b.id)[1].callback_data); // 3 мес
  const bAfter = await prisma.user.findUniqueOrThrow({ where: { id: b.id } });
  assert.ok(bAfter.paidUntil!.getTime() > now + 80 * DAY && bAfter.paidUntil!.getTime() < now + 95 * DAY, "просроченному — 3 месяца от сегодня");
  const bLog = await prisma.membershipLog.findFirstOrThrow({ where: { userId: b.id } });
  assert.deepEqual([bLog.months, bLog.amount], [3, 0]);

  // Без Telegram напомнить нельзя — подсказка про телефон
  await press(`rn:r:${noTg.id}`);
  assert.match(String(answers().at(-1)), /нет Telegram/);
});

test("мест под кнопки не хватает — первыми получают истекающие, срезаются старые просроченные", async () => {
  const { buildMembershipDigestWithActions, RENEWAL_ACTIONS_MAX } = await import("../src/lib/membership-digest");
  await prisma.membershipLog.deleteMany();
  await prisma.dialogMessage.deleteMany();
  await prisma.dialog.deleteMany();
  await prisma.user.deleteMany();
  const now = Date.now();
  for (let i = 1; i <= 35; i++) await prisma.user.create({ data: { firstName: `Просрочен${i}`, status: "active", paidUntil: new Date(now - i * DAY / 2) } });
  for (let i = 1; i <= 10; i++) await prisma.user.create({ data: { firstName: `Истекает${i}`, status: "active", paidUntil: new Date(now + i * DAY) } });
  const d = (await buildMembershipDigestWithActions())!;
  assert.equal(d.actions.length, RENEWAL_ACTIONS_MAX);
  assert.equal(d.actions.filter(a => a.name.startsWith("Истекает")).length, 10, "все истекающие с кнопками");
  assert.ok(d.actions.some(a => a.name === "Просрочен1"), "самый свежий просроченный — с кнопкой");
  assert.ok(!d.actions.some(a => a.name === "Просрочен35"), "самый давний — срезан");
  assert.ok(d.actions[0].name.startsWith("Просрочен") && d.actions.at(-1)!.name.startsWith("Истекает"), "порядок как в тексте");
});
