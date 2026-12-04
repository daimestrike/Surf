import test from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { registerGuest, openEvents } from "../src/lib/guest-events";
import { createGuestMode } from "../src/bot/guest-events";
import type { BotRuntime } from "../src/bot/types";

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-guests-test[^/]*\.db$/);

const day = 86_400_000;
let cat = "";
const ev = (data: Record<string, unknown>) =>
  prisma.event.create({ data: { title: "Нетворкинг", description: "Знакомства", date: new Date(Date.now() + 3 * day), categoryId: cat, ...data } as never });
const vasya = { id: 1001, first_name: "Вася", last_name: "Пупкин", username: "vasya" };

test.before(async () => {
  cat = (await prisma.eventCategory.create({ data: { name: "Нетворкинг" } })).id;
});
test.after(async () => { await prisma.$disconnect(); });

test("записаться гостем можно только на открытое; повтор не заводит второго; лимит соблюдается", async () => {
  const closed = await ev({ title: "Только для своих" });
  await assert.rejects(registerGuest(closed.id, vasya), /закрыта/);

  const open = await ev({ title: "Открытый завтрак", isOpen: true, isFree: true, maxParticipants: 1 });
  assert.deepEqual((await openEvents()).map(e => e.id), [open.id]);
  const first = await registerGuest(open.id, vasya, "8 900 111-22-33");
  assert.equal(first.created, true);
  assert.deepEqual([first.guest.status, first.guest.telegramId, first.guest.phoneDigits, first.guest.addedBy], ["paid", "1001", "79001112233", "бот"]);
  assert.equal((await registerGuest(open.id, vasya)).created, false);
  await assert.rejects(registerGuest(open.id, { id: 1002, first_name: "Петя" }), /Мест не хватит/);

  // Записанного вручную по телефону гостя узнаём и запоминаем его Telegram
  const paid = await ev({ title: "Платный ужин", isOpen: true, price: 3000 });
  await prisma.eventGuest.create({ data: { eventId: paid.id, firstName: "Петя", phone: "+79005556677", phoneDigits: "79005556677", status: "pending" } });
  const petya = await registerGuest(paid.id, { id: 1002, first_name: "Петя" }, "89005556677");
  assert.equal(petya.created, false);
  assert.equal(petya.guest.telegramId, "1002");

  const masha = await registerGuest(paid.id, { id: 1003, first_name: "Маша" });
  assert.equal(masha.guest.status, "pending", "платное — ждёт оплаты");
});

/** Поддельный Telegram-контекст: что бот ответил и что ушло менеджеру */
function harness() {
  const replies: Array<{ text: string; extra?: unknown }> = [];
  const manager: string[] = [];
  const keyboards: unknown[] = [];
  const rt = { notifyManager: async (text: string, _file?: unknown, keyboard?: unknown) => { manager.push(text); keyboards.push(keyboard); return true; } } as unknown as BotRuntime;
  const mode = createGuestMode(rt);
  const ctx = (update: { text?: string; data?: string }, from = { id: 2001, first_name: "Оля", username: "olya" }) => ({
    chat: { type: "private" }, from,
    message: update.text !== undefined ? { text: update.text } : undefined,
    callbackQuery: update.data ? { data: update.data } : undefined,
    reply: async (text: string, extra?: unknown) => { replies.push({ text, extra }); },
    answerCbQuery: async () => {},
    editMessageText: async (text: string, extra?: unknown) => { replies.push({ text, extra }); },
  }) as never;
  return { mode, ctx, replies, manager, keyboards };
}

test("бот: ссылка на открытое → «Записаться гостем» → без номера → записан, менеджер знает; вопросы — менеджеру", async () => {
  const party = await ev({ title: "Вечеринка", isOpen: true, isFree: true });
  const { mode, ctx, replies, manager, keyboards } = harness();

  assert.equal(await mode.handle(ctx({ text: "/start" })), false, "просто незнакомец — обычный путь");
  assert.equal(await mode.handle(ctx({ text: `/start ev_${party.id}` })), true);
  assert.match(replies.at(-1)!.text, /Вечеринка/);
  assert.match(JSON.stringify(replies.at(-1)!.extra), new RegExp(`greg:${party.id}`));

  await mode.handle(ctx({ data: `greg:${party.id}` }));
  assert.match(replies.at(-1)!.text, /Поделитесь номером/);
  assert.equal(await mode.handle(ctx({ text: "Записаться без номера" })), true);
  assert.match(replies.at(-1)!.text, /Вы записаны гостем/);
  assert.match(manager.at(-1)!, /Гость записался на открытое мероприятие[\s\S]*Оля[\s\S]*@olya/);
  const g = await prisma.eventGuest.findFirstOrThrow({ where: { eventId: party.id, telegramId: "2001" } });
  assert.equal(g.status, "paid");

  // Уже записанный гость пишет — сообщение уходит менеджеру, заявку на доступ не создаём
  assert.equal(await mode.handle(ctx({ text: "Можно прийти с другом?" })), true);
  assert.match(manager.at(-1)!, /Сообщение от гостя[\s\S]*Можно прийти с другом/);
  assert.equal(await prisma.joinRequest.count(), 0);
  // …но под ним у менеджера кнопка «Впустить в клуб»
  assert.match(JSON.stringify(keyboards.at(-1)), /Впустить в клуб[\s\S]*jg:2001/);

  // Закрытое мероприятие по ссылке гостю не открывается
  const closed = await ev({ title: "Для своих" });
  assert.equal(await mode.handle(ctx({ text: `/start ev_${closed.id}` }, { id: 2002, first_name: "Чужой", username: "x" })), false);

  // Менеджер нажал «Впустить в клуб»: карточка резидента из гостевой записи
  const { admitGuest } = await import("../src/lib/join-requests");
  const res = await admitGuest("2001");
  assert.equal(res.ok, true);
  const user = await prisma.user.findUniqueOrThrow({ where: { telegramId: "2001" } });
  assert.deepEqual([user.firstName, user.username, user.status], ["Оля", "olya", "active"]);
  assert.equal((await prisma.joinRequest.findUniqueOrThrow({ where: { telegramId: "2001" } })).status, "approved");
  assert.equal((await admitGuest("2001")).alreadyExisted, true, "второе нажатие — уже резидент");
  assert.equal((await admitGuest("9999")).ok, false);
});
