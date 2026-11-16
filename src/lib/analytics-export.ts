import { randomBytes, timingSafeEqual } from "crypto";
import { prisma } from "./prisma";
import { buildAnalytics, type Analytics } from "./analytics";
import { pastEnd, type AnalyticsPeriod } from "./analytics-period";
import { buildRevenue, SOURCE_LABELS, type RevenueSource } from "./revenue";
import { membershipState, formatUntil } from "./membership";

/**
 * Выгрузка аналитики таблицами — в Excel и в Google Таблицы.
 *
 * В Google Таблицы — без Google Cloud и сервисных аккаунтов: лист тянет
 * CSV по секретной ссылке формулой =IMPORTDATA("…"), и Google сам
 * перечитывает её примерно раз в час. Ссылку знает только тот, кому её дали;
 * новая ссылка отзывает старую.
 */

export type Cell = string | number | null;
export interface Table { key: DatasetKey; title: string; header: string[]; rows: Cell[][] }

export const DATASETS = {
  summary: "Сводка",
  months: "По месяцам",
  events: "Мероприятия",
  residents: "Резиденты",
  funnel: "Воронка",
  revenue: "Поступления",
} as const;
export type DatasetKey = keyof typeof DATASETS;
export const isDataset = (v: string | null): v is DatasetKey => !!v && v in DATASETS;

const day = (d: Date | string | null | undefined) => {
  if (!d) return "";
  const t = new Date(d);
  // ГГГГ-ММ-ДД по Москве — Google Таблицы и Excel узнают в этом дату
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
};
const monthName = (key: string) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" });
};

function summary(a: Analytics, p: AnalyticsPeriod, now: Date): Table {
  const r = a.residents, f = a.funnel, e = a.events, m = a.money;
  const rows: Cell[][] = [
    ["Период", `${p.from} — ${p.to}`],
    ["Обновлено", new Date(now).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })],
    ["", ""],
    ["Резиденты · платят сегодня", r.paying],
    ["Всего в клубе", r.total],
    ["На внедрении", r.onboarding],
    ["Истекает членство", r.expiring],
    ["Просрочено членство", r.expired],
    ["Без членства", r.noMembership],
    ["Вошли за период", r.joinedInPeriod],
    ["Вышли за период", r.leftInPeriod],
    ["", ""],
    ["Заявок за период", f.total],
    ["Оплатили", f.paid],
    ["Отказ", f.rejected],
    ["В работе", f.inProgress],
    ["Конверсия в оплату, %", f.conversion],
    ["Дней от заявки до оплаты (в среднем)", f.avgDaysToPaid],
    ["", ""],
    ["Мероприятий проведено", e.count],
    ["Записей (резиденты и гости)", e.registrations],
    ["В среднем на мероприятие", e.avgPerEvent],
    ["Пришли из отмеченных, %", e.attendance],
    ["Резидентов были хотя бы раз, %", e.engaged],
    ["", ""],
    ["Выручка всего, ₽", m.total],
    ...(Object.keys(SOURCE_LABELS) as RevenueSource[]).map(s => [`Выручка: ${SOURCE_LABELS[s]}, ₽`, (m as unknown as Record<string, number>)[s] ?? 0] as Cell[]),
    ["Долг по мастермайнду, ₽", m.receivables.mastermind.debt],
    ["Долг по счетам, ₽", m.receivables.invoices.debt],
  ];
  return { key: "summary", title: DATASETS.summary, header: ["Показатель", "Значение"], rows };
}

function months(a: Analytics): Table {
  const keys = a.residents.joinedByMonth.map(x => (x as { key?: string }).key ?? "");
  const at = <T extends { value: number }>(list: T[], i: number) => list[i]?.value ?? 0;
  const rows: Cell[][] = keys.map((k, i) => {
    const ev = a.events.byMonth[i];
    return [
      monthName(k),
      at(a.residents.joinedByMonth, i), at(a.residents.leftByMonth, i), at(a.residents.inClubByMonth, i),
      at(a.funnel.leadsByMonth, i), at(a.funnel.paidByMonth, i),
      ev?.events ?? 0, ev?.participants ?? 0, ev?.came ?? 0,
      at(a.money.membershipByMonth, i), at(a.money.eventsByMonth, i), at(a.money.mastermindByMonth, i), at(a.money.invoicesByMonth, i),
    ];
  });
  return {
    key: "months", title: DATASETS.months,
    header: ["Месяц", "Новые резиденты", "Вышли", "В клубе на конец месяца", "Заявки", "Оплатили", "Мероприятий", "Участников", "Пришли",
      "Выручка: членство, ₽", "Выручка: мероприятия, ₽", "Выручка: мастермайнд, ₽", "Выручка: счета, ₽"],
    rows,
  };
}

function events(a: Analytics): Table {
  return {
    key: "events", title: DATASETS.events,
    header: ["Дата", "Мероприятие", "Формат", "Резиденты записались", "Гости", "Мест", "Заполнено, %", "Отмечено", "Пришли", "Пришли, %", "Выручка, ₽"],
    rows: [...a.events.rows]
      .sort((x, y) => new Date(x.date).getTime() - new Date(y.date).getTime())
      .map(r => [day(r.date), r.title, r.category, r.registered, r.guests, r.seats || null, r.fill, r.marked, r.came, r.attendance, r.revenue]),
  };
}

/** Резиденты клуба: членство на сегодня и активность за период */
async function residents(p: AnalyticsPeriod, now: Date): Promise<Table> {
  const end = pastEnd(p, now);
  const users = await prisma.user.findMany({
    where: { isStaff: false, isDuplicate: false, stage: { not: "left" } },
    select: {
      firstName: true, lastName: true, username: true, phone: true, stage: true, paidUntil: true, joinedAt: true, createdAt: true, bizField: true,
      tariff: { select: { title: true } },
      registrations: { where: { status: "paid", event: { date: { gte: p.since, lt: end }, status: { not: "cancelled" } } }, select: { attended: true, event: { select: { date: true } } } },
    },
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
  });
  const STATE: Record<string, string> = { active: "действует", expiring: "истекает", expired: "просрочено", none: "не заведено" };
  return {
    key: "residents", title: DATASETS.residents,
    header: ["Резидент", "Telegram", "Телефон", "Направление", "Тариф", "Членство", "Оплачено до", "В клубе с", "Записей за период", "Пришёл", "Последний визит"],
    rows: users.map(u => {
      const came = u.registrations.filter(r => r.attended === true);
      const last = came.map(r => r.event.date).sort((x, y) => y.getTime() - x.getTime())[0];
      return [
        `${u.firstName} ${u.lastName ?? ""}`.trim(), u.username ? `@${u.username}` : "", u.phone ?? "", u.bizField ?? "",
        u.tariff?.title ?? "", STATE[membershipState(u.paidUntil, now)] ?? "", u.paidUntil ? formatUntil(u.paidUntil) : "",
        day(u.joinedAt ?? u.createdAt), u.registrations.length, came.length, day(last),
      ];
    }),
  };
}

function funnel(a: Analytics): Table {
  const f = a.funnel;
  const rows: Cell[][] = [
    ...f.steps.map(s => ["Этап", s.label, s.value, null] as Cell[]),
    ...f.bySource.map(s => ["Источник", s.label, s.value, s.paid] as Cell[]),
    ...f.rejectReasons.map(s => ["Причина отказа", s.label, s.value, null] as Cell[]),
    ...f.byStage.map(s => ["Сейчас на этапе", s.label, s.value, null] as Cell[]),
  ];
  return { key: "funnel", title: DATASETS.funnel, header: ["Раздел", "Название", "Заявок", "Из них оплатили"], rows };
}

async function revenue(p: AnalyticsPeriod, now: Date): Promise<Table> {
  const { entries } = await buildRevenue(p.since, p.until > now ? new Date(now.getTime() + 1) : p.until);
  return {
    key: "revenue", title: DATASETS.revenue,
    header: ["Дата", "Источник", "Кто", "За что", "Сумма, ₽", "Комментарий"],
    rows: [...entries]
      .sort((x, y) => new Date(x.date).getTime() - new Date(y.date).getTime())
      .map(e => [day(e.date), SOURCE_LABELS[e.source], e.who, e.title, e.amount, e.note]),
  };
}

export async function buildTables(p: AnalyticsPeriod, only?: DatasetKey, now = new Date()): Promise<Table[]> {
  const need = (k: DatasetKey) => !only || only === k;
  const a = need("summary") || need("months") || need("events") || need("funnel") ? await buildAnalytics(p, now) : null;
  const out: Table[] = [];
  if (a && need("summary")) out.push(summary(a, p, now));
  if (a && need("months")) out.push(months(a));
  if (a && need("events")) out.push(events(a));
  if (need("residents")) out.push(await residents(p, now));
  if (a && need("funnel")) out.push(funnel(a));
  if (need("revenue")) out.push(await revenue(p, now));
  return out;
}

/** CSV для IMPORTDATA: запятая, кавычки по RFC 4180 */
export function toCsv(t: Table): string {
  const cell = (v: Cell) => {
    if (v === null || v === undefined) return "";
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [t.header, ...t.rows].map(r => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

// ── Секретная ссылка ──────────────────────────────────────────────────────────

export async function getExportToken(): Promise<string> {
  const s = await prisma.botSettings.findUnique({ where: { id: "singleton" }, select: { sheetsExportToken: true } });
  return s?.sheetsExportToken ?? "";
}

/** Новая ссылка; старая сразу перестаёт работать. Пустая — выгрузка выключена */
export async function rotateExportToken(enable: boolean): Promise<string> {
  const token = enable ? randomBytes(24).toString("base64url") : "";
  await prisma.botSettings.upsert({
    where: { id: "singleton" },
    update: { sheetsExportToken: token },
    create: { id: "singleton", sheetsExportToken: token },
  });
  return token;
}

export async function checkExportToken(given: string | null): Promise<boolean> {
  const real = await getExportToken();
  if (!real || !given) return false;
  const a = Buffer.from(real), b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

