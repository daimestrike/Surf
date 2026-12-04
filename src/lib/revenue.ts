/**
 * Выручка клуба — одна лента всех поступлений.
 *
 * Деньги теперь живут в нескольких местах, и аналитика видела только два из
 * них. Здесь они собираются вместе, каждая запись — с источником, датой,
 * плательщиком и ссылкой на то, где её исправить:
 *
 *  - членство — история продлений (MembershipLog): руками, из продаж и из
 *    оплаченных счетов с автопродлением. Сумма правится прямо в ленте;
 *  - мероприятия — подтверждённые участники платных событий. Сумма — то, что
 *    человек заплатил (`paidAmount`), а если не указано — цена события;
 *  - мастермайнды — журнал оплат и возвратов. Журнал бухгалтерский, задним
 *    числом его не правят: ошибку исправляют возвратом в разделе «Мастермайнд»;
 *  - прочие счета — оплаченные счета раздела «Счета и оплаты», кроме тех, что
 *    продлили членство: они уже есть в истории членства, второй раз не считаем.
 */

import { prisma } from "./prisma";
import { mskParts } from "./msk";

export type RevenueSource = "membership" | "events" | "mastermind" | "invoices";

export const SOURCE_LABELS: Record<RevenueSource, string> = {
  membership: "Членство",
  events: "Мероприятия",
  mastermind: "Мастермайнды",
  invoices: "Прочие счета",
};

/** Как исправить запись: прямо в ленте или в своём разделе */
export type RevenueEdit =
  | { kind: "membership"; id: string; userId: string }
  | { kind: "registration"; id: string }
  | { kind: "guest"; id: string }
  | { kind: "link"; href: string; label: string };

export interface RevenueEntry {
  key: string;
  source: RevenueSource;
  date: string;
  /** ₽, целые. Возвраты — с минусом */
  amount: number;
  /** Сумма по умолчанию, если её поправили вручную: цена мероприятия до скидки */
  listAmount: number | null;
  who: string;
  userId: string | null;
  title: string;
  note: string;
  edit: RevenueEdit;
}

export interface Receivables {
  /** ₽ */
  issued: number;
  paid: number;
  debt: number;
  count: number;
  unpaidCount: number;
}

const name = (u: { firstName: string; lastName: string | null } | null | undefined) =>
  u ? `${u.firstName}${u.lastName ? " " + u.lastName : ""}` : "";

export function monthKey(d: Date): string {
  const p = mskParts(d);
  return `${p.year}-${String(p.month + 1).padStart(2, "0")}`;
}

export async function buildRevenue(from: Date, to: Date): Promise<{ entries: RevenueEntry[]; receivables: { mastermind: Receivables; invoices: Receivables } }> {
  const inRange = { gte: from, lt: to };

  const [logs, regs, guests, mmPayments, invoices, mmInvoices] = await Promise.all([
    prisma.membershipLog.findMany({
      where: { createdAt: inRange, amount: { not: 0 } },
      include: { user: { select: { id: true, firstName: true, lastName: true } }, tariff: { select: { title: true } } },
    }),
    prisma.eventRegistration.findMany({
      // Люди из таблицы 2025 года — без денег (сумма 0): в списке поступлений им не место
      where: { status: "paid", event: { date: inRange, isFree: false }, NOT: { paidAmount: 0, event: { archiveKey: { not: null } } } },
      include: { user: { select: { id: true, firstName: true, lastName: true } }, event: { select: { id: true, title: true, date: true, price: true } } },
    }),
    prisma.eventGuest.findMany({
      // Люди из таблицы 2025 года — без денег (сумма 0): в списке поступлений им не место
      where: { status: "paid", event: { date: inRange, isFree: false }, NOT: { paidAmount: 0, event: { archiveKey: { not: null } } } },
      include: { event: { select: { id: true, title: true, date: true, price: true } } },
    }),
    prisma.mastermindPayment.findMany({
      where: { paidAt: inRange },
      include: {
        invoice: {
          include: {
            registration: {
              include: {
                user: { select: { id: true, firstName: true, lastName: true } },
                meeting: { select: { title: true, group: { select: { name: true } } } },
              },
            },
          },
        },
      },
    }),
    // Счёт считаем поступлением в день последней привязанной оплаты — так он
    // попадает в тот месяц, когда деньги реально пришли
    prisma.invoice.findMany({
      where: { archived: false, membershipAppliedAt: null, paidMinor: { gt: 0 } },
      include: {
        user: { select: { id: true, firstName: true, lastName: true } },
        allocations: { include: { transaction: { select: { bookedAt: true } } } },
      },
    }),
    prisma.mastermindInvoice.findMany({ include: { registration: { select: { cancelled: true } } } }),
  ]);

  const entries: RevenueEntry[] = [];

  for (const l of logs) {
    entries.push({
      key: `m:${l.id}`, source: "membership", date: l.createdAt.toISOString(), amount: l.amount, listAmount: null,
      who: name(l.user), userId: l.userId,
      title: l.months > 0 ? `Продление на ${l.months} мес.${l.tariff ? ` · «${l.tariff.title}»` : ""}` : "Членство — дата задана вручную",
      note: [l.source === "sales" ? "из продаж" : l.source === "finance" ? "оплата счёта" : l.adminName, l.note].filter(Boolean).join(" · "),
      edit: { kind: "membership", id: l.id, userId: l.userId },
    });
  }

  for (const r of regs) {
    entries.push({
      key: `r:${r.id}`, source: "events", date: r.event.date.toISOString(), amount: r.paidAmount ?? r.event.price,
      listAmount: r.paidAmount !== null && r.paidAmount !== r.event.price ? r.event.price : null,
      who: name(r.user), userId: r.userId, title: r.event.title,
      // Событие платное, а цены нет — в выручку уходит ноль. Подсвечиваем, чтобы вписали сумму
      note: r.paidAmount === null && r.event.price === 0 ? "цена не указана — впишите сумму" : "",
      edit: { kind: "registration", id: r.id },
    });
  }

  for (const g of guests) {
    entries.push({
      key: `g:${g.id}`, source: "events", date: g.event.date.toISOString(), amount: g.paidAmount ?? g.event.price,
      listAmount: g.paidAmount !== null && g.paidAmount !== g.event.price ? g.event.price : null,
      who: `${g.firstName}${g.lastName ? " " + g.lastName : ""}`, userId: null, title: g.event.title,
      note: g.paidAmount === null && g.event.price === 0 ? "гость · цена не указана — впишите сумму" : "гость",
      edit: { kind: "guest", id: g.id },
    });
  }

  for (const p of mmPayments) {
    const reg = p.invoice.registration;
    entries.push({
      key: `p:${p.id}`, source: "mastermind", date: p.paidAt.toISOString(), amount: Math.round(p.amountMinor / 100), listAmount: null,
      who: name(reg.user), userId: reg.userId,
      title: `${reg.meeting.title} · ${reg.meeting.group.name}`,
      note: [p.amountMinor < 0 ? "возврат" : "", { transfer: "перевод", cash: "наличные", card: "карта" }[p.method] ?? p.method, p.note].filter(Boolean).join(" · "),
      edit: { kind: "link", href: "/mastermind", label: "Исправляется возвратом в «Мастермайнд»" },
    });
  }

  for (const inv of invoices) {
    const booked = inv.allocations.map(a => a.transaction.bookedAt.getTime());
    const when = new Date(booked.length ? Math.max(...booked) : inv.issuedAt.getTime());
    if (when < from || when >= to) continue;
    entries.push({
      key: `i:${inv.id}`, source: "invoices", date: when.toISOString(), amount: Math.round(inv.paidMinor / 100), listAmount: null,
      who: name(inv.user) || inv.payerName, userId: inv.userId,
      title: `Счёт ${inv.oneCNumber || inv.number} · ${inv.description}`,
      note: inv.paidMinor < inv.amountMinor ? `оплачен частично из ${Math.round(inv.amountMinor / 100).toLocaleString("ru-RU")} ₽` : "",
      edit: { kind: "link", href: `/finance${inv.userId ? `?userId=${inv.userId}` : ""}`, label: "Исправляется в «Счета и оплаты»" },
    });
  }

  entries.sort((a, b) => b.date.localeCompare(a.date));

  // Дебиторка — без периода: долг есть долг, когда бы счёт ни выставили
  const allInvoices = await prisma.invoice.findMany({ where: { archived: false }, select: { amountMinor: true, paidMinor: true } });
  const recv = (rows: Array<{ amountMinor: number; paidMinor: number }>): Receivables => {
    const issued = rows.reduce((s, r) => s + r.amountMinor, 0);
    const paid = rows.reduce((s, r) => s + Math.min(r.paidMinor, r.amountMinor), 0);
    return {
      issued: Math.round(issued / 100), paid: Math.round(paid / 100), debt: Math.round((issued - paid) / 100),
      count: rows.length, unpaidCount: rows.filter(r => r.paidMinor < r.amountMinor).length,
    };
  };

  return {
    entries,
    receivables: {
      mastermind: recv(mmInvoices.filter(i => !i.registration.cancelled)),
      invoices: recv(allInvoices),
    },
  };
}
