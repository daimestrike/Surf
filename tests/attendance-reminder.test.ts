import test from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { buildAttendanceAsks } from "../src/lib/attendance-reminder";
import { attendanceKeyboard, registerAttendance } from "../src/bot/attendance";
import type { BotRuntime, ManagerKeyboard } from "../src/bot/types";

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-attendance-test[^/]*\.db$/);

process.env.NEXTAUTH_URL = "https://surf.example";
// 16.10.2026, 10:30 по Москве — утро после бани
const NOW = new Date("2026-10-16T07:30:00Z");
const at = (iso: string) => new Date(`${iso}+03:00`);

type Handler = (ctx: unknown) => Promise<void>;
let handler: Handler;
let sauna: string;

test.before(async () => {
  await prisma.bot.create({ data: { id: "club", displayName: "Клуб", modules: '["club"]', managerTelegramId: "111" } });
  const cat = await prisma.eventCategory.create({ data: { name: "Отдых" } });
  const ev = (title: string, date: Date, data: Record<string, unknown> = {}) =>
    prisma.event.create({ data: { title, date, description: "", categoryId: cat.id, ...data } as never });
  const ivan = await prisma.user.create({ data: { firstName: "Иван", lastName: "Петров" } });
  const anna = await prisma.user.create({ data: { firstName: "Анна", lastName: "Смирнова" } });
  const olga = await prisma.user.create({ data: { firstName: "Ольга" } });

  const e = await ev("БАНЯ", at("2026-10-15T19:00:00"));
  sauna = e.id;
  await prisma.eventRegistration.create({ data: { eventId: e.id, userId: ivan.id, status: "paid" } });
  await prisma.eventRegistration.create({ data: { eventId: e.id, userId: anna.id, status: "paid", attended: false } });
  await prisma.eventRegistration.create({ data: { eventId: e.id, userId: olga.id, status: "pending" } });
  await prisma.eventGuest.create({ data: { eventId: e.id, firstName: "Вася", status: "paid" } });

  // Не спрашиваем: отменённое, перенесённое из таблицы, позавчерашнее, всё отмечено
  const off = await ev("Падел", at("2026-10-15T08:00:00"), { status: "cancelled" });
  await prisma.eventRegistration.create({ data: { eventId: off.id, userId: ivan.id, status: "paid" } });
  const old = await ev("Архив", at("2026-10-15T12:00:00"), { archiveKey: "q2026:1" });
  await prisma.eventRegistration.create({ data: { eventId: old.id, userId: ivan.id, status: "paid" } });
  const before = await ev("Ужин", at("2026-10-14T19:00:00"));
  await prisma.eventRegistration.create({ data: { eventId: before.id, userId: ivan.id, status: "paid" } });
  const marked = await ev("Завтрак", at("2026-10-15T09:00:00"));
  await prisma.eventRegistration.create({ data: { eventId: marked.id, userId: ivan.id, status: "paid", attended: true } });

  const bot = { action: (_: RegExp, fn: Handler) => { handler = fn; } };
  registerAttendance({ bot, cfg: { id: "club" } } as unknown as BotRuntime);
});

test.after(async () => { await prisma.$disconnect(); });

/** Нажатие кнопки: что ответили и какой стала клавиатура */
async function press(data: string, keyboard: ManagerKeyboard["inline_keyboard"], from = 111) {
  const out: { answer?: string; keyboard?: ManagerKeyboard["inline_keyboard"] } = {};
  await handler({
    match: [data, data.slice(3)], from: { id: from },
    callbackQuery: { message: { reply_markup: { inline_keyboard: keyboard } } },
    answerCbQuery: async (t: string) => { out.answer = t; },
    editMessageReplyMarkup: async (m: ManagerKeyboard) => { out.keyboard = m.inline_keyboard; },
  });
  return out;
}

test("утром — только вчерашние мероприятия с неотмеченными подтверждёнными участниками", async () => {
  const asks = await buildAttendanceAsks(NOW);
  assert.equal(asks.length, 1);
  const [ask] = asks;
  assert.equal(ask.eventId, sauna);
  assert.deepEqual(ask.items.map(i => i.name), ["Иван Петров", "Вася (гость)"], "Анна уже отмечена, Ольга не подтверждена");
  assert.match(ask.text, /Кто пришёл на «БАНЯ»/);
  assert.match(ask.text, /15\.10 в 19:00 · участников 3, без отметки 2/);
  assert.match(ask.text, new RegExp(`https://surf\\.example/events\\?view=past&event=${sauna}`));
});

test("кнопки: ✅ / ❌ / ↩ и «Остальные пришли»", async () => {
  const [ask] = await buildAttendanceAsks(NOW);
  const kb = attendanceKeyboard(ask).inline_keyboard;
  const ivanReg = ask.items[0].id, guest = ask.items[1].id;

  assert.equal((await press(`at:y:r:${ivanReg}`, kb, 999)).answer, "Отмечает менеджер");
  assert.equal((await prisma.eventRegistration.findUniqueOrThrow({ where: { id: ivanReg } })).attended, null);

  const no = await press(`at:n:r:${ivanReg}`, kb);
  assert.equal(no.answer, "Отмечено: не пришёл");
  assert.equal((await prisma.eventRegistration.findUniqueOrThrow({ where: { id: ivanReg } })).attended, false);
  assert.equal(no.keyboard![0][0].text, "❌ Иван Петров — не пришёл");

  const undo = await press(`at:u:r:${ivanReg}`, no.keyboard!);
  assert.equal((await prisma.eventRegistration.findUniqueOrThrow({ where: { id: ivanReg } })).attended, null);
  assert.equal(undo.keyboard![0][0].text, "✅ Иван Петров");

  const all = await press(`at:all:${sauna}`, undo.keyboard!);
  assert.equal(all.answer, "Отмечено «был»: 2");
  assert.equal((await prisma.eventRegistration.findUniqueOrThrow({ where: { id: ivanReg } })).attended, true);
  assert.equal((await prisma.eventGuest.findUniqueOrThrow({ where: { id: guest } })).attended, true);
  assert.deepEqual(all.keyboard!.map(r => r[0].text), ["✅ Иван Петров — был", "✅ Вася (гость) — был"], "кнопка «Остальные» убрана");
  const anna = await prisma.eventRegistration.findFirstOrThrow({ where: { eventId: sauna, attended: false } });
  assert.ok(anna, "отмеченную «не пришла» Анну не переписали");

  assert.deepEqual(await buildAttendanceAsks(NOW), [], "всех отметили — больше не спрашиваем");
});
