import { prisma } from "./prisma";
import { askAI } from "./ai";
import { buildPnl, type Pnl } from "./pnl";
import { buildAnalytics } from "./analytics";
import type { AnalyticsPeriod } from "./analytics-period";

/**
 * Разбор финансов ИИ.
 *
 * Модели отдаём только сводные цифры: выручку по источникам и месяцам,
 * расходы по статьям, обязательства, резидентов и воронку. Имён резидентов и
 * контактов в данных нет; у ФОТ — название статьи и должность, как их вписали.
 *
 * Ответ модели идёт дольше, чем держит соединение прокси, поэтому разбор
 * считается в фоне: запрос сразу получает id, окно опрашивает его.
 */

const STALE_MS = 5 * 60_000;

const SYSTEM = `Ты — финансовый консультант бизнес-клуба предпринимателей «Квантум». Клуб зарабатывает на членских взносах резидентов, платных мероприятиях, мастермайндах и прочих счетах.
Тебе дают выгрузку из панели управления за период. Разбери ситуацию как опытный финансовый директор: честно, по делу, с цифрами.

Правила:
- Опирайся только на присланные данные. Чего нет — так и скажи и подскажи, что внести (например, «не внесены налоги с ФОТ»).
- Не выдумывай цифры. Все суммы в рублях; считай аккуратно и показывай расчёт там, где он неочевиден.
- «План» — будущие платежи внутри периода, они ещё не случились.
- Пиши по-русски, коротко и структурно, для владельца клуба, без воды и общих фраз.

Формат ответа (Markdown: заголовки ###, списки «- », **жирный**):
### Коротко
2–3 предложения: в плюсе или в минусе клуб, главное за период.
### Что хорошо
### Риски
### Что сделать
3–6 конкретных шагов с цифрами и ожидаемым эффектом.
### Каких данных не хватает
Если чего-то не хватает для точного вывода.

Если задан вопрос — сначала ответь на него отдельным разделом «### Ответ на вопрос», потом остальное коротко.`;

/** Сводка для модели — компактно, без служебных полей */
export function adviceData(p: Pnl, a: Awaited<ReturnType<typeof buildAnalytics>>) {
  return {
    период: `${p.from} — ${p.to}`,
    итог: { выручка: p.totals.revenue, расходы: p.totals.expenses, прибыль: p.totals.profit, маржа_проц: p.totals.margin, расходы_в_плане: p.totals.planned },
    по_месяцам: p.months.map(m => ({ месяц: m.label, выручка: m.revenue, расходы: m.expenses, прибыль: m.profit, план_расходов: m.planned })),
    выручка_по_источникам: Object.fromEntries(p.revenueBySource.map(s => [s.label, s.value])),
    расходы_по_статьям: Object.fromEntries(p.byCategory.map(c => [c.label, c.value])),
    фот: { за_период: p.payroll.spent, в_месяц_сейчас: p.payroll.monthly, доля_от_выручки_проц: p.payroll.shareOfRevenue },
    обязательства_в_месяц: { всего: p.commitments.monthly, по_статьям: Object.fromEntries(p.commitments.byCategory.map(c => [c.label, c.value])) },
    обычный_месяц_последние_3: { выручка: p.typical.revenue, из_неё_членство: p.typical.membership, расходы: p.typical.expenses },
    статьи_расходов: p.expenses.map(e => ({
      статья: e.title, категория: e.categoryLabel, сумма: e.amount, повтор: e.repeatLabel,
      ...(e.person ? { кто: e.person } : {}), ...(e.note ? { заметка: e.note } : {}),
      с: new Date(e.startDate).toISOString().slice(0, 10), ...(e.endDate ? { по: new Date(e.endDate).toISOString().slice(0, 10) } : {}),
      в_периоде: e.inPeriod,
    })),
    резиденты: {
      платят_сегодня: a.residents.paying, всего_в_клубе: a.residents.total, истекает: a.residents.expiring, просрочено: a.residents.expired,
      вошли_за_период: a.residents.joinedInPeriod, вышли_за_период: a.residents.leftInPeriod,
      членство_в_месяц_на_резидента: p.residents.perResident, нужно_платящих_для_безубыточности: p.residents.breakEven,
    },
    воронка: { заявок: a.funnel.total, оплатили: a.funnel.paid, конверсия_проц: a.funnel.conversion, в_работе: a.funnel.inProgress },
    мероприятия: { проведено: a.events.count, записей: a.events.registrations, выручка: a.events.revenue },
    дебиторка: { мастермайнды: p.receivables.mastermind, счета: p.receivables.invoices },
    деньги_на_счетах: p.bank.balance, запас_месяцев: p.bank.runwayMonths,
  };
}

export async function startAdvice(period: AnalyticsPeriod, question: string, adminName: string): Promise<string> {
  // Не запускаем второй разбор, пока первый ещё думает
  const busy = await prisma.financeAdvice.findFirst({
    where: { status: "pending", createdAt: { gt: new Date(Date.now() - STALE_MS) } },
    select: { id: true },
  });
  if (busy) return busy.id;

  const row = await prisma.financeAdvice.create({
    data: { question: question.slice(0, 1000), periodFrom: period.from, periodTo: period.to, adminName },
  });
  void runAdvice(row.id, period, row.question);
  return row.id;
}

async function runAdvice(id: string, period: AnalyticsPeriod, question: string) {
  try {
    const now = new Date();
    const [p, a] = await Promise.all([buildPnl(period, now), buildAnalytics(period, now)]);
    const data = JSON.stringify(adviceData(p, a));
    const answer = await askAI([
      { role: "system", content: SYSTEM },
      { role: "user", content: `Данные клуба:\n${data}\n\n${question ? `Вопрос владельца: ${question}` : "Разбери финансовое положение клуба за период."}` },
    ], false, undefined, { temperature: 0.3, maxTokens: 2500, timeoutMs: 180_000 });
    if (!answer.trim()) throw new Error("пустой ответ");
    await prisma.financeAdvice.update({ where: { id }, data: { status: "done", answer: answer.trim() } });
  } catch (e) {
    console.error("[finance-advice]", (e as Error).message);
    await prisma.financeAdvice.update({ where: { id }, data: { status: "error", error: "ИИ не ответил — попробуйте ещё раз через минуту" } }).catch(() => null);
  }
}

/** Зависший разбор (процесс перезапустили посреди ответа) — честно помечаем ошибкой */
export async function closeStale() {
  await prisma.financeAdvice.updateMany({
    where: { status: "pending", createdAt: { lt: new Date(Date.now() - STALE_MS) } },
    data: { status: "error", error: "Разбор прервался — запустите ещё раз" },
  });
}
