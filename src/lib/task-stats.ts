import { prisma } from "./prisma";
import { isPaying, residentState, IN_CLUB } from "./resident-state";
import { membershipFilterState } from "./resident-state";
import { buildRevenue } from "./revenue";
import { matchesQuery, type RefOption } from "./task-refs";

/**
 * Цифры для задач: «@стат» вставляет показатель на сегодня — «Платят за
 * членство: 12» — со ссылкой туда, где он считается. Это снимок: цифра в
 * тексте не меняется, а по ссылке видно, сколько сейчас.
 *
 * Считаем только то, что подходит под запрос, — выручка дорогая.
 * Деньги — только тем, кому открыта аналитика
 */

interface StatDef { key: string; words: string; money?: boolean }
const DEFS: StatDef[] = [
  { key: "paying", words: "статистика цифра резиденты платят членство платящие" },
  { key: "inClub", words: "статистика цифра резиденты в клубе всего" },
  { key: "expiring", words: "статистика цифра истекает членство продлить продление" },
  { key: "expired", words: "статистика цифра просрочено членство должники долг" },
  { key: "invited", words: "статистика цифра не вошли бот приглашение" },
  { key: "leads", words: "статистика цифра заявки воронка лиды продажи" },
  { key: "tasks", words: "статистика цифра задачи просрочено" },
  { key: "events", words: "статистика цифра мероприятия впереди события" },
  { key: "revenue", words: "статистика цифра выручка деньги доход оплаты месяц", money: true },
];

const rub = (n: number) => `${Math.round(n).toLocaleString("ru-RU")} ₽`;

export async function statRefs(q: string, canSeeMoney: boolean): Promise<RefOption[]> {
  if (!q) return [];
  const wanted = DEFS.filter(d => (!d.money || canSeeMoney) && matchesQuery(d.words, q)).map(d => d.key);
  if (!wanted.length) return [];
  const has = (k: string) => wanted.includes(k);
  const now = new Date();
  const out: RefOption[] = [];

  if (["paying", "inClub", "expiring", "expired", "invited"].some(has)) {
    const users = await prisma.user.findMany({
      where: { isDuplicate: false },
      select: { status: true, stage: true, isStaff: true, telegramId: true, paidUntil: true },
    });
    const count = (f: (u: (typeof users)[number]) => boolean) => users.filter(f).length;
    if (has("paying")) out.push({ kind: "stat", label: `Платят за членство: ${count(u => isPaying(u, now))}`, href: "/users?who=paying" });
    if (has("inClub")) out.push({ kind: "stat", label: `В клубе: ${count(u => IN_CLUB.includes(residentState(u)))}`, href: "/users?who=in_club" });
    if (has("expiring")) out.push({ kind: "stat", label: `Истекает членство: ${count(u => membershipFilterState(u, now) === "expiring")}`, href: "/users?due=expiring" });
    if (has("expired")) out.push({ kind: "stat", label: `Просрочено членство: ${count(u => membershipFilterState(u, now) === "expired")}`, href: "/users?due=expired" });
    if (has("invited")) out.push({ kind: "stat", label: `Не вошли в бот: ${count(u => residentState(u) === "invited")}`, href: "/users?who=invited" });
  }
  if (has("leads")) {
    const n = await prisma.lead.count({ where: { status: { notIn: ["paid", "rejected"] } } });
    out.push({ kind: "stat", label: `Заявок в работе: ${n}`, href: "/pipeline" });
  }
  if (has("tasks")) {
    const n = await prisma.task.count({ where: { forWhom: "manager", doneAt: null, dueAt: { lt: now } } });
    out.push({ kind: "stat", label: `Задач просрочено: ${n}`, href: "/tasks?view=due" });
  }
  if (has("events")) {
    const n = await prisma.event.count({ where: { isActive: true, date: { gte: now } } });
    out.push({ kind: "stat", label: `Мероприятий впереди: ${n}`, href: "/events" });
  }
  if (has("revenue")) {
    const { entries } = await buildRevenue(new Date(now.getTime() - 30 * 86_400_000), now);
    out.push({ kind: "stat", label: `Выручка за 30 дней: ${rub(entries.reduce((s, e) => s + e.amount, 0))}`, href: "/analytics?tab=revenue" });
  }
  return out.map(r => ({ ...r, hint: `на ${now.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", timeZone: "Europe/Moscow" })}` }));
}
