import test from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { applyBulk, parseBulkAction } from "../src/lib/bulk-users";
import { extendedUntil, formatUntil } from "../src/lib/membership";

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-bulk-test[^/]*\.db$/);

test.after(() => prisma.$disconnect());

test("разбор действия: кривые сроки и даты отклоняются", () => {
  assert.ok("error" in parseBulkAction({ type: "extend", months: 0 }));
  assert.ok("error" in parseBulkAction({ type: "extend", months: 61 }));
  assert.ok("error" in parseBulkAction({ type: "set_until", paidUntil: "31.12.2027" }));
  assert.ok("error" in parseBulkAction({ type: "drop_table" }));
  assert.deepEqual(parseBulkAction({ type: "extend", months: 3, amount: "15000.4" }), { type: "extend", months: 3, tariffId: null, amount: 15000, note: "" });
});

test("продление выбранных: у каждого от своего срока, с историей; сотрудник и вышедший — мимо", async () => {
  const future = new Date(Date.now() + 40 * 86_400_000);
  const active = await prisma.user.create({ data: { firstName: "Действует", paidUntil: future } });
  const expired = await prisma.user.create({ data: { firstName: "Просрочен", paidUntil: new Date("2026-01-31T20:59:59Z") } });
  const none = await prisma.user.create({ data: { firstName: "Без срока" } });
  const staff = await prisma.user.create({ data: { firstName: "Сотрудник", isStaff: true } });
  const left = await prisma.user.create({ data: { firstName: "Вышел", stage: "left" } });

  const r = await applyBulk(
    [active.id, expired.id, none.id, staff.id, left.id, active.id, "нет-такого"],
    { type: "extend", months: 3, amount: 30000, note: "" },
    "Иван"
  );
  assert.equal(r.done, 3);
  assert.deepEqual(r.skipped.map(s => s.reason).sort(), ["вышел из клуба", "карточка не найдена", "сотрудник — членства нет"]);

  const a = await prisma.user.findUniqueOrThrow({ where: { id: active.id } });
  // Действующее — от конца срока: оплаченные дни не сгорают
  assert.equal(formatUntil(a.paidUntil!), formatUntil(extendedUntil(future, 3)));
  const e = await prisma.user.findUniqueOrThrow({ where: { id: expired.id } });
  assert.equal(formatUntil(e.paidUntil!), formatUntil(extendedUntil(null, 3)));

  const logs = await prisma.membershipLog.findMany({ where: { userId: { in: [active.id, expired.id, none.id] } } });
  assert.equal(logs.length, 3);
  assert.ok(logs.every(l => l.months === 3 && l.amount === 30000 && l.adminName === "Иван" && l.note === "массовое продление"));
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: staff.id } })).paidUntil, null);
});

test("точная дата, модераторы и доступ к боту", async () => {
  const u1 = await prisma.user.create({ data: { firstName: "Первый", telegramId: "b1" } });
  const u2 = await prisma.user.create({ data: { firstName: "Второй", telegramId: "b2", isModerator: true } });
  const gone = await prisma.user.create({ data: { firstName: "Ушёл", stage: "left", status: "blocked" } });

  const action = parseBulkAction({ type: "set_until", paidUntil: "2027-12-31" });
  assert.ok(!("error" in action));
  const d = await applyBulk([u1.id, u2.id], action, "");
  assert.equal(d.done, 2);
  const fresh = await prisma.user.findUniqueOrThrow({ where: { id: u1.id } });
  assert.equal(formatUntil(fresh.paidUntil!), "31.12.2027");
  assert.equal(await prisma.membershipLog.count({ where: { userId: u1.id, months: 0 } }), 1);

  const m = await applyBulk([u1.id, u2.id], { type: "moderator", value: true }, "");
  assert.equal(m.done, 1);
  assert.equal(m.skipped[0].reason, "уже модератор");

  const b = await applyBulk([u1.id, gone.id], { type: "access", status: "active" }, "");
  // Вышедшему доступ возвращают возвратом в клуб, а не галочкой
  assert.equal(b.done, 0);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: gone.id } })).status, "blocked");
  const c = await applyBulk([u1.id], { type: "access", status: "blocked" }, "");
  assert.equal(c.done, 1);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: u1.id } })).status, "blocked");
});
