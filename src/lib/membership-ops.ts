import { prisma } from "./prisma";
import { extendedUntil } from "./membership";

/**
 * Продление членства на N месяцев с записью в историю.
 *
 * Одна функция на кнопку «Продлить» в карточке и на быстрое добавление
 * резидента с тарифом: срок и журнал должны считаться одинаково, откуда бы
 * членство ни заводили. Срок идёт от конца текущего периода, если он ещё не
 * наступил: оплаченные дни при досрочном продлении не сгорают.
 */
export async function extendMembership(userId: string, opts: {
  months: number; tariffId: string | null; amount: number; note: string; adminName: string;
}) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { paidUntil: true } });
  const until = extendedUntil(user.paidUntil, opts.months);

  const updated = await prisma.user.update({
    where: { id: userId },
    data: { paidUntil: until, ...(opts.tariffId ? { tariffId: opts.tariffId } : {}) },
    include: { tariff: true },
  });

  await prisma.membershipLog.create({
    data: {
      userId,
      from: user.paidUntil,
      until,
      months: opts.months,
      amount: opts.amount,
      tariffId: opts.tariffId,
      source: "manual",
      adminName: opts.adminName,
      note: opts.note,
    },
  });

  return updated;
}
