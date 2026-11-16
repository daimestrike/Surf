import { mskParts, mskToUtc } from "./msk";

/**
 * Расходы клуба — общая часть для сервера и формы в браузере: категории,
 * повторы, проверка ввода и развёртка повторяющегося расхода в платежи.
 * Без prisma: файл импортируется и интерфейсом.
 */

export const EXPENSE_CATEGORIES = [
  { key: "payroll", label: "ФОТ", hint: "зарплаты, премии, подрядчики в штате", color: "#2a78d6" },
  { key: "taxes", label: "Налоги и взносы", hint: "взносы с ФОТ, налоги, пошлины", color: "#7c5cd6" },
  { key: "rent", label: "Аренда и офис", hint: "аренда, коммуналка, уборка", color: "#eb6834" },
  { key: "marketing", label: "Маркетинг", hint: "реклама, SMM, дизайн, продвижение", color: "#e0457b" },
  { key: "events", label: "Мероприятия", hint: "площадки, кейтеринг, спикеры", color: "#1baf7a" },
  { key: "services", label: "Сервисы и связь", hint: "подписки, телефония, хостинг", color: "#eda100" },
  { key: "other", label: "Прочее", hint: "всё остальное", color: "#8e8e93" },
] as const;

export type CategoryKey = (typeof EXPENSE_CATEGORIES)[number]["key"];

/** Своя категория хранится текстом — её и показываем */
export const categoryLabel = (key: string) => EXPENSE_CATEGORIES.find(c => c.key === key)?.label ?? key;
export const categoryColor = (key: string) => EXPENSE_CATEGORIES.find(c => c.key === key)?.color ?? "#a3a3a8";

export const REPEATS = [
  { key: "once", label: "Разово", months: 0, perMonth: 0 },
  { key: "monthly", label: "Каждый месяц", months: 1, perMonth: 1 },
  { key: "quarterly", label: "Раз в квартал", months: 3, perMonth: 1 / 3 },
  { key: "yearly", label: "Раз в год", months: 12, perMonth: 1 / 12 },
] as const;

export type RepeatKey = (typeof REPEATS)[number]["key"];
export const repeatOf = (key: string) => REPEATS.find(r => r.key === key) ?? REPEATS[0];

export interface ExpenseLike {
  id: string; title: string; category: string; amount: number; repeat: string;
  startDate: Date | string; endDate: Date | string | null; person?: string;
}

export interface Occurrence { expenseId: string; title: string; category: string; amount: number; date: Date }

/**
 * Платежи расхода внутри [since, until). Повторяющийся платится в то же число
 * месяца, что и первый платёж; в коротком месяце — в последний день
 * (31-е в феврале — 28-го или 29-го).
 */
export function occurrences(e: ExpenseLike, since: Date, until: Date): Occurrence[] {
  const start = new Date(e.startDate);
  const end = e.endDate ? new Date(e.endDate) : null;
  const step = repeatOf(e.repeat).months;
  const base = { expenseId: e.id, title: e.title, category: e.category, amount: e.amount };
  if (!step) return start >= since && start < until ? [{ ...base, date: start }] : [];

  const p = mskParts(start);
  const out: Occurrence[] = [];
  for (let i = 0; i < 600; i++) {
    const m = p.month + i * step;
    const lastDay = new Date(Date.UTC(p.year, m + 1, 0)).getUTCDate();
    const date = mskToUtc(p.year, m, Math.min(p.day, lastDay), p.hours, p.minutes);
    if (date >= until || (end && date > end)) break;
    if (date >= since) out.push({ ...base, date });
  }
  return out;
}

/** Сколько расход стоит в месяц сейчас: повторяющийся, уже начавшийся и не закончившийся */
export function monthlyCost(e: ExpenseLike, now: Date): number {
  const r = repeatOf(e.repeat);
  if (!r.months) return 0;
  if (new Date(e.startDate) > now) return 0;
  if (e.endDate && new Date(e.endDate) < now) return 0;
  return Math.round(e.amount * r.perMonth);
}

export interface ExpenseInput {
  title: string; category: string; amount: number; repeat: RepeatKey;
  startDate: Date; endDate: Date | null; person: string; note: string;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
/** ГГГГ-ММ-ДД → полдень по Москве: так дата не уезжает на соседний день ни в каком поясе */
export function dayToDate(v: unknown): Date | null {
  const m = typeof v === "string" ? DAY.exec(v) : null;
  if (!m) return null;
  const d = mskToUtc(+m[1], +m[2] - 1, +m[3], 12, 0);
  return isNaN(d.getTime()) || mskParts(d).day !== +m[3] ? null : d;
}

/** Проверка тела запроса. partial — для правки: можно прислать только меняемые поля */
export function parseExpense(body: Record<string, unknown>, partial = false): Partial<ExpenseInput> | { error: string } {
  const out: Partial<ExpenseInput> = {};
  const has = (k: string) => body[k] !== undefined;

  if (!partial || has("title")) {
    const t = String(body.title ?? "").trim();
    if (!t) return { error: "Назовите расход" };
    if (t.length > 120) return { error: "Название — не длиннее 120 символов" };
    out.title = t;
  }
  if (!partial || has("category")) {
    const c = String(body.category ?? "other").trim();
    if (!c || c.length > 40) return { error: "Категория — от 1 до 40 символов" };
    out.category = c;
  }
  if (!partial || has("amount")) {
    const a = Math.round(Number(String(body.amount ?? "").replace(/\s/g, "").replace(",", ".")));
    if (!Number.isFinite(a) || a <= 0) return { error: "Сумма — больше нуля" };
    if (a > 1_000_000_000) return { error: "Слишком большая сумма" };
    out.amount = a;
  }
  if (!partial || has("repeat")) {
    const r = String(body.repeat ?? "once");
    if (!REPEATS.some(x => x.key === r)) return { error: "Неизвестный повтор" };
    out.repeat = r as RepeatKey;
  }
  if (!partial || has("startDate")) {
    const d = dayToDate(body.startDate);
    if (!d) return { error: "Укажите дату" };
    out.startDate = d;
  }
  if (has("endDate")) {
    if (body.endDate === null || body.endDate === "") out.endDate = null;
    else {
      const d = dayToDate(body.endDate);
      if (!d) return { error: "Некорректная дата окончания" };
      out.endDate = d;
    }
  }
  if (out.startDate && out.endDate && out.endDate < out.startDate) return { error: "Окончание раньше начала" };
  if (has("person")) out.person = String(body.person ?? "").trim().slice(0, 80);
  if (has("note")) out.note = String(body.note ?? "").trim().slice(0, 500);
  return out;
}
