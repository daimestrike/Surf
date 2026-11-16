import { prisma } from "./prisma";
import { buildRevenue, monthKey, SOURCE_LABELS, type RevenueSource } from "./revenue";
import { mskParts, mskToUtc } from "./msk";
import { isPaying } from "./resident-state";
import type { AnalyticsPeriod } from "./analytics-period";
import { EXPENSE_CATEGORIES, categoryLabel, monthlyCost, occurrences, repeatOf, type Occurrence } from "./expenses";

/**
 * Финансы клуба: выручка против расходов.
 *
 * Выручка — та же лента, что на вкладке «Выручка» (членство, мероприятия,
 * мастермайнды, счета). Расходы — то, что вписали руками: разовые и
 * повторяющиеся, развёрнутые в платежи по месяцам. Платёж позже сегодняшнего
 * дня — «план»: его показываем, но в факт прибыли не считаем.
 */

const MONTHS = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const monthLabel = (k: string) => `${MONTHS[+k.slice(5, 7) - 1]} ${k.slice(2, 4)}`;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

export interface PnlMonth {
  key: string; label: string;
  revenue: number; expenses: number; planned: number; profit: number;
  byCategory: Record<string, number>;
}

export async function buildPnl(period: AnalyticsPeriod, now = new Date()) {
  const { since, until, months } = period;

  const [{ entries, receivables }, expenses, users, balances] = await Promise.all([
    buildRevenue(since, until),
    prisma.expense.findMany({ orderBy: [{ category: "asc" }, { startDate: "asc" }] }),
    prisma.user.findMany({
      where: { isStaff: false, isDuplicate: false },
      select: { paidUntil: true, stage: true, status: true, isStaff: true, telegramId: true },
    }),
    prisma.bankBalance.findMany(),
  ]);

  // ── По месяцам ──────────────────────────────────────────────────────────────
  const rows: PnlMonth[] = months.map(key => ({ key, label: monthLabel(key), revenue: 0, expenses: 0, planned: 0, profit: 0, byCategory: {} }));
  const at = new Map(months.map((k, i) => [k, i]));
  const revenueBySource = Object.fromEntries((Object.keys(SOURCE_LABELS) as RevenueSource[]).map(s => [s, 0])) as Record<RevenueSource, number>;
  for (const e of entries) {
    const i = at.get(monthKey(new Date(e.date)));
    if (i !== undefined) rows[i].revenue += e.amount;
    revenueBySource[e.source] += e.amount;
  }

  const paid: Occurrence[] = [], plan: Occurrence[] = [];
  for (const e of expenses) for (const o of occurrences(e, since, until)) (o.date <= now ? paid : plan).push(o);
  for (const o of paid) {
    const r = rows[at.get(monthKey(o.date)) ?? -1];
    if (!r) continue;
    r.expenses += o.amount;
    r.byCategory[o.category] = (r.byCategory[o.category] ?? 0) + o.amount;
  }
  for (const o of plan) { const r = rows[at.get(monthKey(o.date)) ?? -1]; if (r) r.planned += o.amount; }
  for (const r of rows) r.profit = r.revenue - r.expenses;

  const revenue = rows.reduce((s, r) => s + r.revenue, 0);
  const spent = rows.reduce((s, r) => s + r.expenses, 0);
  const planned = rows.reduce((s, r) => s + r.planned, 0);

  const catTotals = new Map<string, number>();
  for (const o of paid) catTotals.set(o.category, (catTotals.get(o.category) ?? 0) + o.amount);
  const byCategory = [...catTotals.entries()]
    .map(([key, value]) => ({ key, label: categoryLabel(key), value, share: pct(value, spent) }))
    .sort((a, b) => b.value - a.value);

  // ── Обязательства на сегодня: во что клуб обходится каждый месяц ────────────
  const monthly = expenses.reduce((s, e) => s + monthlyCost(e, now), 0);
  const payrollMonthly = expenses.filter(e => e.category === "payroll").reduce((s, e) => s + monthlyCost(e, now), 0);
  const categoryKeys: string[] = [...EXPENSE_CATEGORIES.map(c => c.key as string), ...new Set(expenses.map(e => e.category))];
  const fixedByCategory = [...new Set(categoryKeys)]
    .map(key => ({ key, label: categoryLabel(key), value: expenses.filter(e => e.category === key).reduce((s, e) => s + monthlyCost(e, now), 0) }))
    .filter(c => c.value > 0)
    .sort((a, b) => b.value - a.value);

  // ── Три последних полных месяца — «обычный месяц» клуба ─────────────────────
  const p = mskParts(now);
  const last3From = mskToUtc(p.year, p.month - 3, 1, 0, 0), last3To = mskToUtc(p.year, p.month, 1, 0, 0);
  const recent = await buildRevenue(last3From, last3To);
  const avgRevenue = Math.round(recent.entries.reduce((s, e) => s + e.amount, 0) / 3);
  const avgMembership = Math.round(recent.entries.filter(e => e.source === "membership").reduce((s, e) => s + e.amount, 0) / 3);
  const recentExpenses = expenses.flatMap(e => occurrences(e, last3From, last3To)).reduce((s, o) => s + o.amount, 0);
  const avgExpenses = Math.round(recentExpenses / 3);

  const paying = users.filter(u => isPaying(u, now)).length;
  const perResident = paying > 0 && avgMembership > 0 ? Math.round(avgMembership / paying) : null;
  // Сколько платящих резидентов нужно, чтобы членство одно покрывало ежемесячные расходы
  const breakEven = perResident && monthly > 0 ? Math.ceil(monthly / perResident) : null;

  const balanceMinor = balances.reduce((s, b) => s + Number(b.balanceMinor), 0);
  const balance = balances.length ? Math.round(balanceMinor / 100) : null;
  const burn = Math.max(monthly, avgExpenses) - avgRevenue;
  const runwayMonths = balance !== null && burn > 0 ? Math.round((balance / burn) * 10) / 10 : null;

  return {
    from: period.from, to: period.to,
    months: rows,
    totals: { revenue, expenses: spent, planned, profit: revenue - spent, margin: pct(revenue - spent, revenue) },
    revenueBySource: (Object.keys(SOURCE_LABELS) as RevenueSource[]).map(s => ({ key: s, label: SOURCE_LABELS[s], value: revenueBySource[s] })),
    byCategory,
    payroll: { spent: catTotals.get("payroll") ?? 0, monthly: payrollMonthly, shareOfRevenue: pct(catTotals.get("payroll") ?? 0, revenue) },
    commitments: { monthly, byCategory: fixedByCategory, recurring: expenses.filter(e => monthlyCost(e, now) > 0).length },
    typical: { revenue: avgRevenue, membership: avgMembership, expenses: avgExpenses },
    residents: { paying, perResident, breakEven },
    bank: { balance, fetchedAt: balances.map(b => b.fetchedAt).sort((a, b) => b.getTime() - a.getTime())[0] ?? null, runwayMonths },
    receivables: { mastermind: receivables.mastermind.debt, invoices: receivables.invoices.debt },
    expenses: expenses.map(e => ({
      id: e.id, title: e.title, category: e.category, categoryLabel: categoryLabel(e.category), amount: e.amount,
      repeat: e.repeat, repeatLabel: repeatOf(e.repeat).label, startDate: e.startDate, endDate: e.endDate,
      person: e.person, note: e.note, monthly: monthlyCost(e, now),
      inPeriod: occurrences(e, since, until).filter(o => o.date <= now).reduce((s, o) => s + o.amount, 0),
      active: monthlyCost(e, now) > 0 || (e.repeat === "once" && e.startDate >= since && e.startDate < until),
    })),
  };
}

export type Pnl = Awaited<ReturnType<typeof buildPnl>>;
