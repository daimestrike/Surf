import test from "node:test";
import assert from "node:assert/strict";
import { Telegraf, Telegram } from "telegraf";
import type { Update } from "telegraf/types";
import { prisma } from "../src/lib/prisma";
import { registerTournament } from "../src/bot/tournament";
import { tournamentText, type TournamentSender } from "../src/lib/tournament";
import type { BotRuntime, BotConfig } from "../src/bot/types";

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-tournament-test[^/]*\.db$/);

const ORGANIZER = 500;
const day = 86_400_000;

/** Настоящий Telegraf, но вместо Telegram — запись вызовов */
function harness(botId: string) {
  const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
  const manager: Array<{ text: string; keyboard?: unknown; file?: unknown }> = [];
  const sent: Array<{ chatId: string; text: string; image?: string; markup?: unknown }> = [];
  const bot = new Telegraf("1:test");
  bot.botInfo = { id: 1, is_bot: true, first_name: "Турнир", username: "padel_test_bot", can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false } as never;
  // Telegraf заводит свой Telegram на каждый апдейт — подменяем на уровне класса
  (Telegram.prototype as unknown as { callApi: unknown }).callApi = async (method: string, payload: Record<string, unknown>) => {
    calls.push({ method, payload });
    return { message_id: calls.length, date: 0, chat: { id: 1, type: "private" }, text: "" };
  };
  const cfg = { id: botId, token: "", username: "padel_test_bot", displayName: "Турнир", modules: ["tournament"], isPrimary: false, managerTelegramId: String(ORGANIZER), aiModel: "", aiPromptExtra: "", joinCode: "" } as BotConfig;
  const rt: BotRuntime = { bot, cfg, notifyManager: async (text, file, keyboard) => { manager.push({ text, file, keyboard }); return true; } };
  const sender: TournamentSender = {
    text: async (chatId, text, markup) => { sent.push({ chatId, text, markup }); return { ok: true }; },
    photo: async (chatId, image, caption) => { sent.push({ chatId, text: caption, image }); return { ok: true }; },
  };
  registerTournament(rt, { sender });

  let updateId = 0;
  const from = (id: number) => ({ id, is_bot: false, first_name: "Иван", last_name: "Петров", username: `u${id}` });
  const chat = (id: number) => ({ id, type: "private" as const, first_name: "Иван" });
  const say = (id: number, text: string) => bot.handleUpdate({ update_id: ++updateId, message: { message_id: updateId, date: 0, chat: chat(id), from: from(id), text, ...(text.startsWith("/") ? { entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }] } : {}) } } as Update);
  const press = (id: number, data: string, text = "") => bot.handleUpdate({ update_id: ++updateId, callback_query: { id: String(updateId), from: from(id), chat_instance: "x", data, message: { message_id: 1, date: 0, chat: chat(id), text } } } as Update);
  const contact = (id: number, phone: string, owner = id) => bot.handleUpdate({ update_id: ++updateId, message: { message_id: updateId, date: 0, chat: chat(id), from: from(id), contact: { phone_number: phone, first_name: "Иван", user_id: owner } } } as Update);
  const photo = (id: number) => bot.handleUpdate({ update_id: ++updateId, message: { message_id: updateId, date: 0, chat: chat(id), from: from(id), photo: [{ file_id: "receipt-1", file_unique_id: "r1", width: 1, height: 1 }] } } as Update);
  const texts = () => calls.filter(c => c.method === "sendMessage" || c.method === "sendPhoto").map(c => String(c.payload.text ?? c.payload.caption ?? ""));
  return { bot, calls, manager, sent, say, press, contact, photo, texts };
}

let botId = "";
test.before(async () => {
  botId = (await prisma.bot.create({ data: { token: "1:test", username: "padel_test_bot", modules: '["tournament"]', managerTelegramId: String(ORGANIZER) } })).id;
});
test.after(async () => { await prisma.$disconnect(); });

test("нет активного турнира — регистрация закрыта", async () => {
  const h = harness(botId);
  await h.say(1, "/start");
  assert.match(h.texts().at(-1)!, /Регистрация на турнир сейчас закрыта/);
});

test("анкета целиком → заявка организатору → реквизиты резидента → чек → подтверждение", async () => {
  const t = await prisma.tournament.create({ data: { title: "Падел-турнир", date: new Date(Date.now() + 10 * day), place: "360 Padel", chatUrl: "https://t.me/+chat", channelUrl: "https://t.me/kvantum", qrResident: "https://example.com/qr.png" } });
  // Резидент клуба с тем же телефоном — организатор увидит пометку
  await prisma.user.create({ data: { firstName: "Иван", lastName: "Петров", phone: "+79001112233", phoneDigits: "79001112233", status: "active" } });
  const h = harness(botId);
  const me = 10;

  await h.say(me, `/start t_${t.id}`);
  assert.match(h.texts().join("\n"), /Приветствуем Вас на турнире по паделу[\s\S]*Укажите вашу фамилию и имя/);
  await h.say(me, "Петров Иван");
  assert.match(h.texts().at(-1)!, /номер телефона/);
  await h.contact(me, "+7 900 111-22-33", 999);
  assert.match(h.texts().at(-1)!, /свой номер/, "чужой контакт не принимаем");
  await h.say(me, "12");
  assert.match(h.texts().at(-1)!, /Не похоже на номер/);
  await h.contact(me, "+7 900 111-22-33");
  assert.match(h.texts().at(-1)!, /предпринимателем/);
  await h.press(me, "tn:ent:y");
  await h.press(me, "tn:ent:y");
  assert.match(String(h.calls.filter(c => c.method === "answerCallbackQuery").at(-1)!.payload.text), /уже позади/, "старая кнопка второй раз не срабатывает");
  await h.press(me, "tn:cat:4"); // B
  assert.match(h.texts().at(-1)!, /суммарный рейтинг пары не превышает 7\.0/);
  await h.press(me, "tn:cb:y");
  await h.press(me, "tn:pt:yes");
  await h.say(me, "Сергей, +7 900 555-66-77");
  await h.press(me, "tn:rk:n");
  assert.ok(h.texts().some(x => /360 Padel, 300 ₽\/час/.test(x)), "условия аренды ракетки");
  await h.press(me, "tn:kd:y");
  assert.match(h.texts().at(-1)!, /заявка зафиксирована/);

  const e = await prisma.tournamentEntry.findFirstOrThrow({ where: { tournamentId: t.id, telegramId: String(me) } });
  assert.deepEqual(
    [e.status, e.fullName, e.phoneDigits, e.entrepreneur, e.category, e.categoryAgreed, e.partner, e.partnerInfo, e.racket, e.kids],
    ["new", "Петров Иван", "79001112233", true, "B", true, "yes", "Сергей, +7 900 555-66-77", false, true],
  );
  assert.ok(e.residentId, "резидент найден по телефону");
  const note = h.manager.at(-1)!;
  assert.match(note.text, /Подана заявка на турнир![\s\S]*Петров Иван[\s\S]*Резидент клуба: Иван Петров[\s\S]*Категория: B \(согласен/);
  assert.match(JSON.stringify(note.keyboard), new RegExp(`tf:r:${e.id}[\\s\\S]*tf:g:${e.id}`));

  // Кнопку организатора чужой нажать не может
  await h.press(me, `tf:r:${e.id}`);
  assert.equal(h.sent.length, 0);
  await h.press(ORGANIZER, `tf:r:${e.id}`, "Подана заявка");
  assert.equal(h.sent.at(-1)!.image, "https://example.com/qr.png");
  assert.match(h.sent.at(-1)!.text, /Взнос за участие — 2\s500 ₽/);
  assert.equal((await prisma.tournamentEntry.findUniqueOrThrow({ where: { id: e.id } })).status, "awaiting_payment");

  // Повторный /start — статус, а не анкета заново
  await h.say(me, "/start");
  assert.match(h.texts().at(-1)!, /Статус: <b>Ждём оплату/);

  await h.photo(me);
  assert.match(h.texts().at(-1)!, /Чек получен/);
  const receipt = h.manager.at(-1)!;
  assert.match(receipt.text, /ЧЕК ОБ ОПЛАТЕ[\s\S]*2\s500 ₽/);
  assert.deepEqual(receipt.file, { fileId: "receipt-1", kind: "photo" });
  assert.equal((await prisma.tournamentEntry.findUniqueOrThrow({ where: { id: e.id } })).status, "receipt");

  await h.press(ORGANIZER, `tp:${e.id}`, "ЧЕК");
  const paid = await prisma.tournamentEntry.findUniqueOrThrow({ where: { id: e.id } });
  assert.equal(paid.status, "paid");
  assert.match(h.sent.at(-1)!.text, /Ждём вас на турнире \d+ [а-я]+ в \d\d:\d\d, 360 Padel/);
  assert.match(JSON.stringify(h.sent.at(-1)!.markup), /t\.me\/\+chat/);
});

test("не предприниматель — отказ и открытый канал; /start — заново", async () => {
  const t = (await prisma.tournament.findFirstOrThrow({ where: { title: "Падел-турнир" } }));
  const h = harness(botId);
  const me = 20;
  await h.say(me, "/start");
  await h.say(me, "Сидоров Пётр");
  await h.say(me, "8 (900) 222-33-44");
  await h.press(me, "tn:ent:n");
  assert.match(h.texts().at(-1)!, /только для действующих предпринимателей/);
  const rejectedMsg = h.calls.filter(c => c.method === "sendMessage").at(-1)!;
  assert.match(JSON.stringify(rejectedMsg.payload.reply_markup), /t\.me\/kvantum/);
  const e = await prisma.tournamentEntry.findFirstOrThrow({ where: { tournamentId: t.id, telegramId: String(me) } });
  assert.deepEqual([e.status, e.statusReason], ["rejected", "не предприниматель"]);
  assert.equal(h.manager.length, 0, "организатору отказ не шлём");

  await h.say(me, "/start");
  const again = await prisma.tournamentEntry.findUniqueOrThrow({ where: { id: e.id } });
  assert.deepEqual([again.status, again.step, again.entrepreneur], ["draft", "name", null]);
});

test("чек не подходит → снова ждём оплату; вопрос участника — организатору", async () => {
  const t = await prisma.tournament.findFirstOrThrow({ where: { title: "Падел-турнир" } });
  const h = harness(botId);
  const e = await prisma.tournamentEntry.create({ data: { tournamentId: t.id, botId, telegramId: "30", fullName: "Гость Гостев", step: "done", status: "receipt", fee: 4000 } });
  await h.press(ORGANIZER, `tx:${e.id}`, "ЧЕК");
  assert.match(h.sent.at(-1)!.text, /пришлите чек ещё раз/);
  assert.equal((await prisma.tournamentEntry.findUniqueOrThrow({ where: { id: e.id } })).status, "awaiting_payment");

  await h.say(30, "Можно приехать к 11?");
  assert.match(h.manager.at(-1)!.text, /Сообщение участника турнира[\s\S]*Гость Гостев[\s\S]*Можно приехать к 11/);
  assert.match(h.texts().at(-1)!, /Передали организатору/);
});

test("тексты: свои вместо стандартных, подстановки", async () => {
  const t = await prisma.tournament.findFirstOrThrow({ where: { title: "Падел-турнир" } });
  assert.match(tournamentText(t, "paymentText", { fee: 4000 }), /4\s000 ₽/);
  const custom = await prisma.tournament.update({ where: { id: t.id }, data: { paidText: "Ждём на «{турнир}» в {место}!" } });
  assert.equal(tournamentText(custom, "paidText"), "Ждём на «Падел-турнир» в 360 Padel!");
});
