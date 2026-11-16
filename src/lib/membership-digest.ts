import { prisma } from "./prisma";
import { daysLeft, formatUntil, EXPIRING_SOON_DAYS, days } from "./membership";

/**
 * Ежедневная сводка о продлениях для менеджера.
 *
 * Список «у кого кончается членство» бесполезен, если в него надо заходить:
 * пропущенное продление никак себя не проявляет — человек просто продолжает
 * ходить, а деньги не приходят. Поэтому раз в сутки он приходит сам.
 *
 * Сводка уходит только менеджеру. Самим резидентам бот ничего не пишет:
 * рассылка «пора платить» — решение владельца клуба, а не побочный эффект
 * появления сроков в базе.
 */

/** Кому под сводкой нужны кнопки «Напомнить» / «Продлено» */
export interface RenewalAction { id: string; name: string }

/**
 * Кнопки — тем, кого реально продлевают: истекающим и просроченным за
 * последний месяц. Давно просроченные остаются строкой в списке: напоминать
 * им каждое утро бессмысленно. Telegram держит до 100 кнопок — по две в ряд
 */
export const RENEWAL_ACTION_DAYS = 30;
export const RENEWAL_ACTIONS_MAX = 40;

/** Текст сводки или null, если продлевать некого — молчим, а не шлём пустое */
export async function buildMembershipDigest(now: Date = new Date()): Promise<string | null> {
  return (await buildMembershipDigestWithActions(now))?.text ?? null;
}

/** Сводка и список людей для кнопок под ней */
export async function buildMembershipDigestWithActions(now: Date = new Date()): Promise<{ text: string; actions: RenewalAction[] } | null> {
  const dueBefore = new Date(now.getTime() + (EXPIRING_SOON_DAYS + 1) * 86_400_000);

  const users = await prisma.user.findMany({
    // Сотрудники клуба членство не покупают — в сводке о продлениях им не место
    where: { status: "active", isStaff: false, paidUntil: { not: null, lte: dueBefore } },
    orderBy: { paidUntil: "asc" },
    select: {
      id: true, firstName: true, lastName: true, username: true, phone: true, paidUntil: true,
      tariff: { select: { title: true } },
    },
  });
  if (users.length === 0) return null;

  // Сводка уходит с разметкой HTML: имя «<Компания>» иначе ломало бы всё сообщение
  const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const line = (u: (typeof users)[number]) => {
    const name = esc(`${u.firstName} ${u.lastName ?? ""}`.trim());
    const contact = esc(u.phone ?? (u.username ? `@${u.username}` : ""));
    const left = daysLeft(u.paidUntil!, now);
    const when = left < 0 ? `просрочено на ${days(left)}` : left === 0 ? "сегодня" : left === 1 ? "завтра" : `через ${days(left)}`;
    return `— ${name}${contact ? ` · ${contact}` : ""}\n   до ${formatUntil(u.paidUntil!)} · ${when}${u.tariff ? ` · ${esc(u.tariff.title)}` : ""}`;
  };

  const expired = users.filter((u) => daysLeft(u.paidUntil!, now) < 0);
  const soon = users.filter((u) => daysLeft(u.paidUntil!, now) >= 0);

  const parts = [`🗓 <b>Продления членства</b>`];
  if (expired.length > 0) {
    parts.push(`\n<b>Уже просрочено — ${expired.length}</b>\n${expired.map(line).join("\n")}`);
  }
  if (soon.length > 0) {
    parts.push(`\n<b>Истекает в ближайшие ${EXPIRING_SOON_DAYS} дней — ${soon.length}</b>\n${soon.map(line).join("\n")}`);
  }
  // Не хватает места на всех — кнопки в первую очередь истекающим (их можно
  // продлить без перерыва), остаток — просроченным, начиная с самых свежих.
  // Порядок рядов — как в тексте: просроченные, потом истекающие
  const soonWithButtons = soon.slice(0, RENEWAL_ACTIONS_MAX);
  const recentExpired = expired
    .filter((u) => daysLeft(u.paidUntil!, now) >= -RENEWAL_ACTION_DAYS)
    .reverse()
    .slice(0, RENEWAL_ACTIONS_MAX - soonWithButtons.length);
  const actions = [...recentExpired, ...soonWithButtons]
    .map((u) => ({ id: u.id, name: `${u.firstName} ${u.lastName ?? ""}`.trim() }));

  parts.push(actions.length
    ? `\nКнопки ниже: 🔔 — напомнить человеку (сначала покажу текст), ✅ — отметить продление.`
    : `\nВ панели: «Резиденты» → фильтр «Истекает».`);

  return { text: parts.join("\n"), actions };
}
