import test from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { occurrences, monthlyCost, parseExpense, dayToDate } from "../src/lib/expenses";
import { periodFromParams } from "../src/lib/analytics-period";
import { buildPnl } from "../src/lib/pnl";
import { startAdvice } from "../src/lib/finance-advice";

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-expenses-test[^/]*\.db$/);

// ИИ подменён: запоминаем, что ему отправили
const sent: string[] = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes("/chat/completions")) {
    sent.push(String(init?.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: "### Коротко\nКлуб в плюсе." } }] }), { status: 200 });
  }
  throw new Error(`Неожиданный запрос ${url}`);
}) as typeof fetch;

test.after(async () => { globalThis.fetch = originalFetch; await prisma.$disconnect(); });

const D = (s: string) => dayToDate(s)!;
const since = D("2026-01-01"), until = D("2027-01-01");
const base = { id: "e", title: "x", category: "payroll", amount: 100_000, endDate: null as Date | null };

test("повторы: то же число, в коротком месяце — последний день; окончание включительно", () => {
  const m = occurrences({ ...base, repeat: "monthly", startDate: D("2026-01-31"), endDate: D("2026-04-30") }, since, until);
  assert.deepEqual(m.map(o => o.date.toISOString().slice(0, 10)), ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);

  const q = occurrences({ ...base, repeat: "quarterly", startDate: D("2025-11-15") }, since, until);
  assert.deepEqual(q.map(o => o.date.toISOString().slice(0, 10)), ["2026-02-15", "2026-05-15", "2026-08-15", "2026-11-15"]);

  assert.equal(occurrences({ ...base, repeat: "once", startDate: D("2025-12-31") }, since, until).length, 0);
  assert.equal(occurrences({ ...base, repeat: "once", startDate: D("2026-06-01") }, since, until).length, 1);
  assert.equal(occurrences({ ...base, repeat: "yearly", startDate: D("2024-03-10") }, since, until)[0].date.toISOString().slice(0, 10), "2026-03-10");
});

test("сколько стоит в месяц: год — двенадцатая часть, закончившийся и будущий — ноль", () => {
  const now = D("2026-06-15");
  assert.equal(monthlyCost({ ...base, repeat: "yearly", amount: 120_000, startDate: D("2026-01-01") }, now), 10_000);
  assert.equal(monthlyCost({ ...base, repeat: "monthly", startDate: D("2026-01-01"), endDate: D("2026-05-31") }, now), 0);
  assert.equal(monthlyCost({ ...base, repeat: "monthly", startDate: D("2026-07-01") }, now), 0);
  assert.equal(monthlyCost({ ...base, repeat: "once", startDate: D("2026-06-01") }, now), 0);
});

test("ввод расхода проверяется", () => {
  assert.deepEqual(parseExpense({ title: "", amount: 1, repeat: "once", startDate: "2026-01-01" }), { error: "Назовите расход" });
  assert.ok("error" in parseExpense({ title: "ФОТ", amount: "-5", repeat: "once", startDate: "2026-01-01" }));
  assert.ok("error" in parseExpense({ title: "ФОТ", amount: 5, repeat: "weekly", startDate: "2026-01-01" }));
  assert.ok("error" in parseExpense({ title: "ФОТ", amount: 5, repeat: "monthly", startDate: "2026-02-30" }));
  assert.ok("error" in parseExpense({ title: "ФОТ", amount: 5, repeat: "monthly", startDate: "2026-03-01", endDate: "2026-02-01" }));
  const ok = parseExpense({ title: " Зарплата ", amount: "80 000", repeat: "monthly", startDate: "2026-01-05", category: "payroll" });
  assert.ok(!("error" in ok));
  assert.equal(ok.title, "Зарплата");
  assert.equal(ok.amount, 80_000);
  assert.deepEqual(parseExpense({ note: "премия" }, true), { note: "премия" });
});

test("финансы за период: прибыль по месяцам, план, обязательства и безубыточность", async () => {
  const now = D("2026-03-20");
  const tariff = await prisma.tariff.create({ data: { title: "Год", price: 120_000, months: 12 } });
  for (const [i, name] of ["Анна", "Борис"].entries()) {
    const u = await prisma.user.create({ data: { firstName: name, lastName: "Секретова", telegramId: String(500 + i), paidUntil: D("2026-12-31") } });
    // Членство оплачено помесячно: по 30 000 в декабре, январе и феврале
    for (const m of ["2025-12-10", "2026-01-10", "2026-02-10"]) {
      await prisma.membershipLog.create({ data: { userId: u.id, amount: 30_000, months: 1, tariffId: tariff.id, createdAt: D(m) } });
    }
  }
  await prisma.expense.create({ data: { title: "Зарплата менеджера", category: "payroll", person: "Менеджер", amount: 50_000, repeat: "monthly", startDate: D("2026-01-25") } });
  await prisma.expense.create({ data: { title: "Аренда", category: "rent", amount: 20_000, repeat: "monthly", startDate: D("2026-01-01"), endDate: D("2026-02-28") } });
  await prisma.expense.create({ data: { title: "Баннер", category: "marketing", amount: 7_000, repeat: "once", startDate: D("2026-02-14") } });

  const period = periodFromParams(new URLSearchParams("from=2026-01-01&to=2026-03-31"), now);
  assert.ok(!("error" in period));
  const p = await buildPnl(period, now);

  assert.deepEqual(p.months.map(m => [m.revenue, m.expenses, m.planned, m.profit]), [
    [60_000, 70_000, 0, -10_000],
    [60_000, 77_000, 0, -17_000],
    [0, 0, 50_000, 0], // зарплата 25 марта — ещё впереди
  ]);
  assert.equal(p.totals.revenue, 120_000);
  assert.equal(p.totals.expenses, 147_000);
  assert.equal(p.totals.planned, 50_000);
  assert.equal(p.totals.margin, -22.5);
  assert.deepEqual(p.byCategory.map(c => c.key), ["payroll", "rent", "marketing"]);
  assert.equal(p.payroll.spent, 100_000);

  // Сегодня клуб обходится в 50 000: аренда закончилась, баннер разовый
  assert.equal(p.commitments.monthly, 50_000);
  assert.equal(p.payroll.monthly, 50_000);
  // Обычный месяц — декабрь…февраль: (60+60+60)/3 выручки
  assert.equal(p.typical.revenue, 60_000);
  assert.equal(p.typical.expenses, Math.round((70_000 + 77_000) / 3));
  // Членство 60 000 в месяц на двоих → 30 000 с человека, чтобы покрыть 50 000 — нужно двое
  assert.deepEqual(p.residents, { paying: 2, perResident: 30_000, breakEven: 2 });
  assert.equal(p.bank.balance, null);
});

test("разбор ИИ: в фоне, сохраняется, в модель не уходят имена резидентов", async () => {
  const period = periodFromParams(new URLSearchParams("from=2026-01-01&to=2026-03-31"), D("2026-03-20"));
  assert.ok(!("error" in period));
  const id = await startAdvice(period, "Можем ли нанять ещё менеджера?", "Тест");
  // Второй запуск, пока первый думает, — тот же разбор
  assert.equal(await startAdvice(period, "ещё раз", "Тест"), id);

  let row = await prisma.financeAdvice.findUniqueOrThrow({ where: { id } });
  for (let i = 0; i < 50 && row.status === "pending"; i++) {
    await new Promise(r => setTimeout(r, 50));
    row = await prisma.financeAdvice.findUniqueOrThrow({ where: { id } });
  }
  assert.equal(row.status, "done");
  assert.equal(row.answer, "### Коротко\nКлуб в плюсе.");
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Можем ли нанять ещё менеджера/);
  assert.match(sent[0], /Зарплата менеджера/);
  assert.doesNotMatch(sent[0], /Секретова|Анна|Борис/);
});
