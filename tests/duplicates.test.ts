import test from "node:test";
import assert from "node:assert/strict";
import type { User } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { findDuplicateGroups, findUnboundCardByUsername, loadDupCards, type DupCard } from "../src/lib/duplicates";
import { mergedFields } from "../src/lib/merge-users";
import { handleKnownUsername } from "../src/bot/onboarding";

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-dups-test[^/]*\.db$/);

let seq = 0;
function card(over: Partial<DupCard>): DupCard {
  return {
    id: `u${++seq}`, firstName: "Имя", lastName: null, telegramId: null, username: null, phone: null, phoneDigits: null,
    source: "excel", isStaff: false, isDuplicate: false, createdAt: new Date("2026-08-18"), lastActivity: null,
    filled: 0, registrations: 0, payments: 0, paidUntil: null, ...over,
  };
}

test.after(() => prisma.$disconnect());

test("таблица + бот с тем же @username: оставляем карточку с Telegram, даже если таблица заполнена полнее", () => {
  // Как Артём Федоров на проде
  const excel = card({ firstName: "Артем", lastName: "Федоров", username: "Artbizor", filled: 6, registrations: 1, paidUntil: new Date("2027-01-01") });
  const bot = card({ firstName: "Артем", lastName: "Федоров", username: "artbizor", telegramId: "331370344", source: "bot_request", filled: 3, registrations: 1, createdAt: new Date("2026-10-18") });
  const [g] = findDuplicateGroups([excel, bot]);
  assert.equal(g.keepId, bot.id);
  assert.equal(g.sure, true);
  assert.ok(g.matchedBy.includes("username"));
  assert.match(g.keepWhy, /Telegram/);
});

test("одно имя без фамилии и разные Telegram — разные люди, не дубли", () => {
  // Две Ксении на проде: сотрудница и резидентка
  const a = card({ firstName: "Ксения", telegramId: "861071593", username: "kksukks", isStaff: true });
  const b = card({ firstName: "Ксения", telegramId: "956412341", username: "KseniaZavyalova1" });
  assert.deepEqual(findDuplicateGroups([a, b]), []);
});

test("тёзки с разными Telegram не склеиваются и через карточку из таблицы", () => {
  const excel = card({ firstName: "Иван", lastName: "Петров", username: "petrov_i" });
  const tg1 = card({ firstName: "Иван", lastName: "Петров", telegramId: "1", username: "petrov_i" });
  const tg2 = card({ firstName: "Иван", lastName: "Петров", telegramId: "2", username: "other" });
  const groups = findDuplicateGroups([tg2, excel, tg1]);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].cards.map(c => c.id).sort(), [excel.id, tg1.id].sort());
  assert.equal(groups[0].keepId, tg1.id);
});

test("обе без Telegram: решает последняя активность, потом заполненность", () => {
  const old = card({ firstName: "Анна", lastName: "Ким", filled: 9, lastActivity: new Date("2026-09-01") });
  const fresh = card({ firstName: "Анна", lastName: "Ким", filled: 2, lastActivity: new Date("2026-11-10") });
  let [g] = findDuplicateGroups([old, fresh]);
  assert.equal(g.keepId, fresh.id);
  assert.equal(g.sure, false); // совпало только имя
  assert.match(g.keepWhy, /активность/);

  const full = card({ firstName: "Олег", lastName: "Ли", filled: 8 });
  const empty = card({ firstName: "олег", lastName: "ЛИ ", filled: 1 });
  [g] = findDuplicateGroups([empty, full]);
  assert.equal(g.keepId, full.id);
});

test("совпал телефон при разном написании имени — уверенный дубль", () => {
  const a = card({ firstName: "Маша 🌸", telegramId: "5", phoneDigits: "79001234567", source: "bot_start" });
  const b = card({ firstName: "Мария", lastName: "Иванова", phoneDigits: "79001234567" });
  const [g] = findDuplicateGroups([a, b]);
  assert.equal(g.sure, true);
  assert.equal(g.keepId, a.id);
});

test("при объединении имя берём из карточки менеджера, а не из Telegram", () => {
  const keep = { id: "k", firstName: "Маша 🌸", lastName: null, source: "bot_start", isModerator: false, notes: null } as unknown as User;
  const del = { id: "d", firstName: "Мария", lastName: "Иванова", source: "excel", isModerator: true, notes: null } as unknown as User;
  const data = mergedFields(keep, del);
  assert.equal(data.firstName, "Мария");
  assert.equal(data.lastName, "Иванова");
  assert.equal(data.isModerator, true);
  // Обе карточки менеджерские — имя оставленной не трогаем
  assert.equal(mergedFields({ ...keep, source: "manual" } as User, del).firstName, undefined);
});

test("бот узнаёт человека из таблицы по @username и не заводит вторую карточку", async () => {
  const excel = await prisma.user.create({ data: { firstName: "Владислав", lastName: "Злобин", username: "ValdisZlobin", source: "excel", phone: "+7 900 1" } });
  await prisma.user.createMany({ data: [
    { firstName: "Двойник", username: "twin" },
    { firstName: "Двойник 2", username: "@Twin" },
  ] });

  assert.equal((await findUnboundCardByUsername("@valdiszlobin"))?.id, excel.id);
  assert.equal(await findUnboundCardByUsername("twin"), null); // две карточки с одним ником — решает менеджер
  assert.equal(await findUnboundCardByUsername(undefined), null);

  const from = { id: 531431070, is_bot: false, first_name: "Vlad", username: "valdiszlobin" };
  const res = await handleKnownUsername(from);
  assert.equal(res.kind, "bound");
  assert.equal(res.userId, excel.id);
  const bound = await prisma.user.findUniqueOrThrow({ where: { id: excel.id } });
  assert.equal(bound.telegramId, "531431070");
  assert.equal(bound.firstName, "Владислав"); // имя из списка клуба не затёрто ником
  assert.equal(await prisma.user.count({ where: { lastName: "Злобин" } }), 1);

  // Уже привязан — второй раз по нику не находится
  assert.equal(await findUnboundCardByUsername("valdiszlobin"), null);
});

test("из базы: активность — по сообщениям человека, записям и оплатам", async () => {
  const u = await prisma.user.create({ data: { firstName: "Инга", lastName: "Миракян", telegramId: "593376994", username: "Inga_Mirakyan" } });
  const d = await prisma.dialog.create({ data: { userId: u.id } });
  await prisma.dialogMessage.create({ data: { dialogId: d.id, text: "привет", fromBot: false, createdAt: new Date("2026-10-06T10:00:00Z") } });
  await prisma.dialogMessage.create({ data: { dialogId: d.id, text: "ответ бота", fromBot: true, createdAt: new Date("2026-11-01T10:00:00Z") } });
  await prisma.dialogMessage.create({ data: { dialogId: d.id, text: "ответ менеджера", fromAdmin: true, createdAt: new Date("2026-11-02T10:00:00Z") } });
  await prisma.user.create({ data: { firstName: "Инга", lastName: "Миракян", username: "Inga_Mirakyan", source: "excel", inn: "1", bizField: "x" } });

  const cards = await loadDupCards();
  const tg = cards.find(c => c.id === u.id)!;
  // Ответы бота и менеджера — не активность человека
  assert.equal(tg.lastActivity?.toISOString(), "2026-10-06T10:00:00.000Z");
  const g = findDuplicateGroups(cards).find(x => x.cards.some(c => c.id === u.id))!;
  assert.equal(g.keepId, u.id);
});
