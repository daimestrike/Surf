import { prisma } from "./prisma";
import { daysLeft, formatUntil, days as daysWord, EXPIRING_SOON_DAYS } from "./membership";
import { mskParts } from "./msk";

/**
 * Входящие менеджера: всё, что ждёт решения человека, одним списком.
 *
 * До этого каждый сигнал жил в своём разделе — чек в продажах, продление
 * в резидентах, задача во внедрении, встреча в заявке, — и утро начиналось
 * с обхода семи страниц. Здесь они собраны и отсортированы по срочности;
 * каждая строка открывает нужную карточку прямо поверх дашборда.
 */

export interface InboxItem {
  key: string;
  /** critical — просрочено или деньги, warn — ждёт сегодня, info — просто напоминание */
  tone: "critical" | "warn" | "info";
  title: string;
  sub: string;
  card?: { kind: "lead" | "user"; id: string };
  href?: string;
  /** Для сортировки: меньше — выше */
  weight: number;
  /**
   * Однотипные строки, которые на дашборде схлопываются в одну: 36 раз
   * «Просрочено на 14 дней — …» подряд прятали чек и встречу, ради которых
   * менеджер и открывает список
   */
  group?: InboxGroup;
  /** Имя — для короткого перечня в схлопнутой строке */
  person?: string;
}

export type InboxGroup = "expired" | "expiring" | "stale" | "waiting";

const name = (u: { firstName: string; lastName: string | null }) => `${u.firstName} ${u.lastName ?? ""}`.trim();
const mskDay = (d: Date) => { const p = mskParts(d); return Math.floor(Date.UTC(p.year, p.month, p.day) / 86_400_000); };

export async function buildInbox(now = new Date()): Promise<InboxItem[]> {
  const today = mskDay(now);
  const items: InboxItem[] = [];
  const staleAfter = new Date(now.getTime() - 3 * 86_400_000);

  const [leads, tasks, expiring, dialogs, coffee] = await Promise.all([
    prisma.lead.findMany({
      where: { status: { notIn: ["paid", "rejected"] } },
      select: { id: true, firstName: true, lastName: true, status: true, updatedAt: true, stageChangedAt: true, meetingAt: true, verified: true, invoiceFile: true, invoiceSentAt: true, contractSentAt: true, assigneeId: true, proofFile: true },
    }),
    prisma.task.findMany({
      where: { forWhom: "manager", doneAt: null, dueAt: { lte: new Date(now.getTime() + 86_400_000) } },
      include: { user: { select: { id: true, firstName: true, lastName: true } }, lead: { select: { id: true, firstName: true, lastName: true } } },
      orderBy: { dueAt: "asc" },
    }),
    prisma.user.findMany({
      where: { status: "active", isStaff: false, stage: { not: "left" }, paidUntil: { not: null, lte: new Date(now.getTime() + (EXPIRING_SOON_DAYS + 1) * 86_400_000) } },
      select: { id: true, firstName: true, lastName: true, paidUntil: true, tariff: { select: { title: true } } },
      orderBy: { paidUntil: "asc" },
    }),
    prisma.dialog.count({ where: { status: "needs_manager" } }),
    prisma.coffeeMatch.count({ where: { status: "proposed" } }),
  ]);

  for (const l of leads) {
    const card = { kind: "lead" as const, id: l.id };
    const who = name(l);
    const since = l.stageChangedAt ?? l.updatedAt;
    const idle = Math.floor((now.getTime() - since.getTime()) / 86_400_000);

    if (l.status === "proof_sent") {
      items.push({ key: `proof:${l.id}`, tone: "critical", title: `Чек на проверке — ${who}`, sub: "Подтвердите оплату или отклоните", card, weight: 10 });
      continue;
    }
    if (l.status === "meeting" && l.meetingAt) {
      const d = mskDay(l.meetingAt) - today;
      if (d === 0) items.push({ key: `meet:${l.id}`, tone: "warn", title: `Сегодня встреча — ${who}`, sub: l.meetingAt.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" }), card, weight: 15 });
      else if (d === 1) items.push({ key: `meet:${l.id}`, tone: "info", title: `Завтра встреча — ${who}`, sub: "Бот напомнит вечером", card, weight: 40 });
      else if (d < 0) items.push({ key: `meet:${l.id}`, tone: "warn", title: `Встреча прошла — ${who}`, sub: "Отметьте итог и переведите к верификации", card, weight: 20 });
      continue;
    }
    if (l.status === "meeting" && !l.meetingAt) {
      items.push({ key: `meet:${l.id}`, tone: "warn", title: `Не назначена встреча — ${who}`, sub: "Согласуйте дату и укажите её в карточке", card, weight: 25 });
      continue;
    }
    if (l.status === "verification" && l.verified === "pending") {
      items.push({ key: `verif:${l.id}`, tone: "warn", title: `Ждёт верификации — ${who}`, sub: "Проверьте ИП/ООО и поставьте вердикт", card, weight: 25 });
      continue;
    }
    if (l.status === "contract") {
      if (!l.invoiceSentAt) items.push({ key: `inv:${l.id}`, tone: "warn", title: `Не отправлен счёт — ${who}`, sub: l.invoiceFile ? "Файл загружен — нажмите «Отправить»" : "Загрузите счёт в карточке", card, weight: 25 });
      continue;
    }
    if (["awaiting_payment", "awaiting_proof"].includes(l.status) && idle >= 5) {
      items.push({ key: `wait:${l.id}`, tone: "info", title: `Ждём оплату ${daysWord(idle)} — ${who}`, sub: "Напомните человеку или переведите в отказ", card, weight: 45, group: "waiting", person: who });
      continue;
    }
    if (["new", "contacted", "approved"].includes(l.status) && since <= staleAfter) {
      items.push({ key: `stale:${l.id}`, tone: "info", title: `Без движения ${daysWord(idle)} — ${who}`, sub: l.assigneeId ? "Заявка стоит на месте" : "Ответственный не назначен", card, weight: l.assigneeId ? 50 : 35, group: "stale", person: who });
    }
  }

  for (const t of tasks) {
    // Выборка взяла и завтрашние — отсекаем по московскому дню
    if (t.dueAt && mskDay(t.dueAt) > today) continue;
    const overdue = t.dueAt ? mskDay(t.dueAt) < today : false;
    const who = t.user ? name(t.user) : t.lead ? name(t.lead) : "";
    items.push({
      key: `task:${t.id}`,
      tone: overdue ? "critical" : "warn",
      title: `${t.title}${who ? ` — ${who}` : ""}`,
      sub: overdue ? `Просрочено на ${daysWord(mskDay(t.dueAt!) - today)}` : "Задача на сегодня",
      card: t.user ? { kind: "user", id: t.user.id } : t.lead ? { kind: "lead", id: t.lead.id } : undefined,
      weight: overdue ? 12 : 30,
    });
  }

  for (const u of expiring) {
    const left = daysLeft(u.paidUntil!, now);
    items.push({
      key: `exp:${u.id}`,
      tone: left < 0 ? "critical" : left <= 3 ? "warn" : "info",
      title: `${left < 0 ? `Просрочено на ${daysWord(left)}` : left === 0 ? "Истекает сегодня" : `Истекает через ${daysWord(left)}`} — ${name(u)}`,
      sub: `до ${formatUntil(u.paidUntil!)}${u.tariff ? ` · ${u.tariff.title}` : ""}`,
      card: { kind: "user", id: u.id },
      weight: left < 0 ? 11 : left <= 3 ? 22 : 42,
      group: left < 0 ? "expired" : "expiring",
      person: name(u),
    });
  }

  if (dialogs > 0) items.push({ key: "dialogs", tone: "critical", title: `Ждут ответа в диалогах — ${dialogs}`, sub: "Резиденты написали, бот передал менеджеру", href: "/dialogs", weight: 5 });
  if (coffee > 0) items.push({ key: "coffee", tone: "info", title: `Пары Квантум Кофе на решение — ${coffee}`, sub: "Знакомства не уйдут, пока вы не подтвердите", href: "/coffee", weight: 48 });

  return items.sort((a, b) => a.weight - b.weight);
}
