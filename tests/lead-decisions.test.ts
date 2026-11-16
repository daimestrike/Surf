import test from "node:test";
import assert from "node:assert/strict";
import { Telegraf, Telegram } from "telegraf";
import { prisma } from "../src/lib/prisma";

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-lead-decisions-test[^/]*\.db$/);

const MANAGER = 4242;
const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
const realCall = Telegram.prototype.callApi;
Telegram.prototype.callApi = (async (method: string, payload: Record<string, unknown>) => {
  calls.push({ method, payload });
  return method === "sendMessage" ? { message_id: 1 } : true;
}) as never;
// Приглашение человеку уходит через мост ботов — отвечаем «доставлено»
const realFetch = globalThis.fetch;
globalThis.fetch = (async () => new Response(JSON.stringify({ ok: true }), { status: 200 })) as typeof fetch;

test.after(async () => {
  Telegram.prototype.callApi = realCall;
  globalThis.fetch = realFetch;
  await prisma.$disconnect();
});

const cfg = { id: "sales", token: "1:test", username: "sales_bot", displayName: "Продажи", modules: ["sales" as const], isPrimary: false, managerTelegramId: String(MANAGER), aiModel: "", aiPromptExtra: "", joinCode: "" };

let update = 1;
const press = (bot: Telegraf, data: string, fromId = MANAGER) => bot.handleUpdate({
  update_id: update++,
  callback_query: {
    id: String(update), chat_instance: "x", data,
    from: { id: fromId, is_bot: false, first_name: "Менеджер" },
    message: { message_id: 7, date: 0, chat: { id: fromId, type: "private", first_name: "Менеджер" }, text: "🧲 Новая заявка" },
  },
} as never);

const answers = () => calls.filter(c => c.method === "answerCallbackQuery").map(c => c.payload.text);
const last = (method: string) => [...calls].reverse().find(c => c.method === method)?.payload;

async function setup() {
  await prisma.bot.create({ data: { id: "sales", displayName: "Продажи", modules: '["sales"]', managerTelegramId: String(MANAGER) } });
  await prisma.bot.create({ data: { id: "club", displayName: "Клуб", username: "club_bot", modules: '["club"]', isPrimary: true, managerTelegramId: String(MANAGER) } });
  const tariff = await prisma.tariff.create({ data: { title: "Годовой", price: 120000, period: "за год", months: 12 } });
  const { registerLeadDecisions } = await import("../src/bot/lead-decisions");
  const bot = new Telegraf("1:test");
  bot.botInfo = { id: 1, is_bot: true, first_name: "Продажи", username: "sales_bot" } as never;
  registerLeadDecisions({ bot, cfg, notifyManager: async () => true });
  return { bot, tariff };
}

test("кнопки под заявкой: принять по чеку, спросить без чека, без оплаты, чужой не может", async () => {
  const { bot, tariff } = await setup();

  // Чек есть — «Принять» сразу записывает оплату и срок по тарифу
  const withProof = await prisma.lead.create({ data: { botId: "sales", telegramId: "501", firstName: "Ольга", tariffId: tariff.id, status: "proof_sent", proofFileId: "file-1" } });

  // Чужой (не менеджер бота) нажать не может
  await press(bot, `ld:ok:${withProof.id}`, 999);
  assert.equal(answers().at(-1), "Это решение принимает менеджер");
  assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: withProof.id } })).status, "proof_sent");

  await press(bot, `ld:ok:${withProof.id}`);
  const admitted = await prisma.lead.findUniqueOrThrow({ where: { id: withProof.id } });
  assert.equal(admitted.status, "paid");
  const user = await prisma.user.findUniqueOrThrow({ where: { id: admitted.userId! } });
  assert.equal(user.telegramId, "501");
  assert.ok(user.paidUntil, "срок членства записан");
  assert.equal(await prisma.membershipLog.count({ where: { userId: user.id } }), 1);
  assert.match(String(last("editMessageText")?.text), /Принят в клуб<\/b> — оплата по тарифу «Годовой», членство до/);
  assert.equal((await prisma.stageLog.findFirstOrThrow({ where: { leadId: withProof.id, to: "paid" } })).adminName, "Менеджер (Telegram)");

  // Повторное нажатие не начисляет срок второй раз
  await press(bot, `ld:paid:${withProof.id}`);
  assert.equal(answers().at(-1), "Уже в клубе");
  assert.equal(await prisma.membershipLog.count({ where: { userId: user.id } }), 1);

  // Чека нет — сначала вопрос про оплату, заявка не меняется
  const noProof = await prisma.lead.create({ data: { botId: "sales", telegramId: "502", firstName: "Пётр", tariffId: tariff.id, status: "awaiting_payment" } });
  await press(bot, `ld:ok:${noProof.id}`);
  assert.equal(answers().at(-1), "Оплата получена?");
  const rows = (last("editMessageReplyMarkup")?.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> }).inline_keyboard;
  assert.deepEqual(rows.map(r => r[0].callback_data), [`ld:paid:${noProof.id}`, `ld:free:${noProof.id}`, `ld:back:${noProof.id}`]);
  assert.match(rows[0][0].text, /Оплачено: «Годовой», 120\s000 ₽ за год/);
  assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: noProof.id } })).status, "awaiting_payment");

  // «Назад» возвращает исходную кнопку
  await press(bot, `ld:back:${noProof.id}`);
  assert.deepEqual((last("editMessageReplyMarkup")?.reply_markup as { inline_keyboard: unknown[][] }).inline_keyboard.length, 1);

  // Без оплаты — резидент без срока и без платежа
  await press(bot, `ld:free:${noProof.id}`);
  const free = await prisma.lead.findUniqueOrThrow({ where: { id: noProof.id } });
  assert.equal(free.status, "paid");
  const freeUser = await prisma.user.findUniqueOrThrow({ where: { id: free.userId! } });
  assert.equal(freeUser.paidUntil, null);
  assert.equal(await prisma.membershipLog.count({ where: { userId: freeUser.id } }), 0);
  assert.match(String(last("editMessageText")?.text), /без оплаты/);
  assert.equal((await prisma.stageLog.findFirstOrThrow({ where: { leadId: noProof.id, to: "paid" } })).note, "Принят без оплаты из Telegram");

  // Без тарифа «оплачено» не предлагаем — нечем считать срок
  const noTariff = await prisma.lead.create({ data: { botId: "sales", telegramId: "503", firstName: "Инна", status: "new" } });
  await press(bot, `ld:ok:${noTariff.id}`);
  const r2 = (last("editMessageReplyMarkup")?.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> }).inline_keyboard;
  assert.deepEqual(r2.map(r => r[0].callback_data), [`ld:free:${noTariff.id}`, `ld:back:${noTariff.id}`]);
  await press(bot, `ld:paid:${noTariff.id}`);
  assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: noTariff.id } })).status, "new");
});

test("сотрудник с Telegram подписывается своим именем из панели", async () => {
  const staff = await prisma.user.create({ data: { firstName: "Ангелина", lastName: "С.", telegramId: "7777", isStaff: true } });
  await prisma.admin.create({ data: { email: "a@test", password: "x", name: "Ангелина Смолянова", role: "admin", staffUserId: staff.id } });
  await prisma.bot.update({ where: { id: "sales" }, data: { managerTelegramId: "7777" } });
  const tariff = await prisma.tariff.findFirstOrThrow();
  const lead = await prisma.lead.create({ data: { botId: "sales", telegramId: "504", firstName: "Глеб", tariffId: tariff.id, status: "proof_sent", proofFile: "chek.jpg" } });
  const { registerLeadDecisions } = await import("../src/bot/lead-decisions");
  const bot = new Telegraf("1:test");
  bot.botInfo = { id: 1, is_bot: true, first_name: "Продажи", username: "sales_bot" } as never;
  registerLeadDecisions({ bot, cfg, notifyManager: async () => true });
  await press(bot, `ld:ok:${lead.id}`, 7777);
  assert.equal((await prisma.stageLog.findFirstOrThrow({ where: { leadId: lead.id, to: "paid" } })).adminName, "Ангелина Смолянова (Telegram)");
});

test("новый человек в чате клуба: менеджеру в личку с кнопками, в группу ничего; «Не сейчас» и «Принять»", async () => {
  await prisma.bot.update({ where: { id: "club" }, data: { managerTelegramId: String(MANAGER) } });
  const { createBot } = await import("../src/bot/index");
  const club = createBot({ ...cfg, id: "club", username: "club_bot", displayName: "Клуб", modules: ["club" as const], isPrimary: true });
  club.botInfo = { id: 2, is_bot: true, first_name: "Клуб", username: "club_bot" } as never;
  const resident = await prisma.user.create({ data: { firstName: "Резидент", telegramId: "600" } });

  const join = (members: object[]) => club.handleUpdate({
    update_id: update++,
    message: {
      message_id: 1, date: 0, chat: { id: -1001, type: "supergroup", title: "КВАНТУМ КОММЬЮНИТИ" },
      from: { id: 600, is_bot: false, first_name: "Резидент" },
      new_chat_members: members,
    },
  } as never);

  calls.length = 0;
  await join([
    { id: 600, is_bot: false, first_name: "Резидент" },
    { id: 601, is_bot: false, first_name: "Новичок", username: "newbie" },
    { id: 3, is_bot: true, first_name: "Другой бот" },
  ]);
  const sent = calls.filter(c => c.method === "sendMessage");
  assert.equal(sent.length, 1, "только про не-резидента");
  assert.equal(String(sent[0].payload.chat_id), String(MANAGER), "в личку менеджеру, не в группу");
  assert.match(String(sent[0].payload.text), /Новый человек в чате клуба[\s\S]*Новичок<\/b> @newbie[\s\S]*КВАНТУМ КОММЬЮНИТИ/);
  const buttons = (sent[0].payload.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> }).inline_keyboard[0];
  const request = await prisma.joinRequest.findUniqueOrThrow({ where: { telegramId: "601" } });
  assert.deepEqual(buttons.map(b => b.callback_data), [`jr:ok:${request.id}`, `jr:skip:${request.id}`]);
  assert.ok(await prisma.groupMember.findFirst({ where: { chatId: "-1001", telegramId: "601" } }), "участник записан");

  // Второй вход того же человека — без повторного уведомления
  calls.length = 0;
  await join([{ id: 601, is_bot: false, first_name: "Новичок" }]);
  assert.equal(calls.filter(c => c.method === "sendMessage").length, 0);

  // «Не сейчас»: заявка убрана, а не отклонена — сам напишет боту, придёт заново
  await press(club, `jr:skip:${request.id}`);
  assert.equal(await prisma.joinRequest.count({ where: { telegramId: "601" } }), 0);
  assert.match(String(last("editMessageText")?.text), /Не принимаем/);

  // «Принять»: карточка резидента создана
  await join([{ id: 602, is_bot: false, first_name: "Мария", last_name: "К." }]);
  const r2 = await prisma.joinRequest.findUniqueOrThrow({ where: { telegramId: "602" } });
  await press(club, `jr:ok:${r2.id}`);
  const created = await prisma.user.findUniqueOrThrow({ where: { telegramId: "602" } });
  assert.deepEqual([created.firstName, created.status], ["Мария", "active"]);
  assert.equal((await prisma.joinRequest.findUniqueOrThrow({ where: { id: r2.id } })).status, "approved");
  assert.ok(resident);
});

test("незнакомец заблокировал бота — ни ответа, ни «заявки на доступ», ни ошибки", async () => {
  const { createBot } = await import("../src/bot/index");
  const club = createBot({ ...cfg, id: "club", username: "club_bot", displayName: "Клуб", modules: ["club" as const], isPrimary: true });
  club.botInfo = { id: 2, is_bot: true, first_name: "Клуб", username: "club_bot" } as never;
  const errors: unknown[] = [];
  const original = console.error;
  console.error = (...a: unknown[]) => { errors.push(a); };
  calls.length = 0;
  try {
    const stranger = { id: 719279121, is_bot: false, first_name: "Юлия" };
    await club.handleUpdate({
      update_id: update++,
      my_chat_member: {
        chat: { id: stranger.id, type: "private", first_name: "Юлия" }, from: stranger, date: 0,
        old_chat_member: { user: { id: 2, is_bot: true, first_name: "Клуб" }, status: "member" },
        new_chat_member: { user: { id: 2, is_bot: true, first_name: "Клуб" }, status: "kicked", until_date: 0 },
      },
    } as never);
  } finally { console.error = original; }
  assert.deepEqual(calls.map(c => c.method), [], "боту нечего отправлять");
  assert.equal(await prisma.joinRequest.count({ where: { telegramId: "719279121" } }), 0);
  assert.equal(errors.length, 0);
});

test("длинное уведомление менеджеру обрезается простым текстом, а не теряется", async () => {
  const { fitTelegramHtml, TG_TEXT_LIMIT } = await import("../src/lib/tg-html");
  const short = "<b>Коротко</b> &amp; ясно";
  assert.deepEqual(fitTelegramHtml(short), { text: short, html: true });
  const long = `🙋 <b>Резидент пишет</b>\n\n${"очень длинный текст ".repeat(400)}`;
  const fit = fitTelegramHtml(long, "полностью — в панели");
  assert.equal(fit.html, false);
  assert.ok(fit.text.length <= TG_TEXT_LIMIT);
  assert.match(fit.text, /^🙋 Резидент пишет\n\nочень/);
  assert.match(fit.text, /… \(полностью — в панели\)$/);
  assert.doesNotMatch(fit.text, /<b>/);

  // Через notifyManager: в Telegram уходит обрезанное, без parse_mode
  const { createBot, notifyManager } = await import("../src/bot/index");
  const club = createBot({ ...cfg, id: "club", username: "club_bot", displayName: "Клуб", modules: [], isPrimary: true });
  calls.length = 0;
  assert.equal(await notifyManager(club, { ...cfg, id: "club", displayName: "Клуб", modules: [] }, long), true);
  const sent = calls.find(c => c.method === "sendMessage")!.payload;
  assert.ok(String(sent.text).length <= TG_TEXT_LIMIT);
  assert.equal(sent.parse_mode, undefined);
});

test("сводка о продлениях на полсотни человек приходит несколькими сообщениями, никто не теряется", async () => {
  const { splitTelegramHtml, TG_TEXT_LIMIT } = await import("../src/lib/tg-html");
  // Как на проде: 36 просроченных и 17 истекающих
  const people = Array.from({ length: 53 }, (_, i) => `— Резидент ${i + 1} · +7 900 000-00-${String(i).padStart(2, "0")}\n   до 1 декабря 2026 · через 2 недели · Годовой клубный`);
  const digest = [`🗓 <b>Продления членства</b>`, `\n<b>Уже просрочено — 36</b>\n${people.slice(0, 36).join("\n")}`, `\n<b>Истекает в ближайшие 14 дней — 17</b>\n${people.slice(36).join("\n")}`, `\nВ панели: «Резиденты» → фильтр «Истекает».`].join("\n");
  assert.ok(digest.length > TG_TEXT_LIMIT);
  const parts = splitTelegramHtml(digest)!;
  assert.ok(parts.length >= 2);
  assert.ok(parts.every(p => p.length <= TG_TEXT_LIMIT));
  for (let i = 1; i <= 53; i++) assert.ok(parts.some(p => p.includes(`Резидент ${i} ·`)), `Резидент ${i} на месте`);
  // Тег, растянутый на несколько строк, честно не разрезать — тогда обрезка
  assert.equal(splitTelegramHtml(`<b>${"строка\n".repeat(900)}</b>`), null);

  const { createBot, notifyManager } = await import("../src/bot/index");
  const club = createBot({ ...cfg, id: "club", username: "club_bot", displayName: "Клуб", modules: [], isPrimary: true });
  calls.length = 0;
  const kb = { inline_keyboard: [[{ text: "ok", callback_data: "x" }]] };
  assert.equal(await notifyManager(club, { ...cfg, id: "club", displayName: "Клуб", modules: [] }, digest, undefined, kb), true);
  const sent = calls.filter(c => c.method === "sendMessage").map(c => c.payload);
  assert.equal(sent.length, parts.length);
  assert.ok(sent.every(p => p.parse_mode === "HTML"));
  assert.deepEqual(sent.map(p => !!p.reply_markup), [...Array(parts.length - 1).fill(false), true], "кнопки — под последней частью");
});

test("сводка экранирует имена: «<Компания>» не ломает разметку", async () => {
  const { buildMembershipDigest } = await import("../src/lib/membership-digest");
  await prisma.user.create({ data: { firstName: "ООО <Ромашка>", status: "active", paidUntil: new Date(Date.now() + 3 * 86_400_000) } });
  const text = (await buildMembershipDigest())!;
  assert.match(text, /ООО &lt;Ромашка&gt;/);
});
