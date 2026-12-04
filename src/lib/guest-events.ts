import { prisma } from "./prisma";
import { phoneDigits } from "./invite";
import { withEventSeats, ensureEventSeats, RegistrationError } from "./event-registration";

/**
 * Открытые мероприятия: записаться может кто угодно, не только резидент.
 *
 * Сотрудник включает «Открытое» в карточке мероприятия. Человек без карточки
 * резидента пишет клубному боту (или приходит по ссылке ?start=ev_<id>) — бот
 * показывает открытые мероприятия и записывает его гостем: EventGuest с его
 * Telegram, именем из Telegram и телефоном, если поделился. Карточку
 * резидента гость не получает — клубные рассылки и подбор пар его не касаются.
 *
 * Лимит мест бот соблюдает. Бесплатное — сразу в списке участников, платное —
 * «ждёт оплаты», пока менеджер не подтвердит в панели.
 */

export const GUEST_ADDED_BY = "бот";

/** Можно ли сейчас записаться гостем */
const bookable = { isOpen: true, isActive: true, showInBot: true, status: { not: "cancelled" } } as const;

export async function openEvents(now = new Date()) {
  return prisma.event.findMany({
    where: { ...bookable, date: { gte: now } },
    orderBy: { date: "asc" },
    take: 10,
    include: { category: true, registrations: { where: { status: "paid", walkIn: false } }, guests: { where: { status: "paid", walkIn: false } } },
  });
}

export async function openEvent(id: string, now = new Date()) {
  return prisma.event.findFirst({
    where: { id, ...bookable, date: { gte: now } },
    include: { category: true, registrations: { where: { status: "paid", walkIn: false } }, guests: { where: { status: "paid", walkIn: false } } },
  });
}

/** Записи этого человека гостем: недавние и будущие — чтобы узнавать его в боте */
export async function guestBookings(telegramId: string, now = new Date()) {
  return prisma.eventGuest.findMany({
    where: { telegramId, status: { in: ["paid", "pending"] }, event: { date: { gte: new Date(now.getTime() - 7 * 86_400_000) } } },
    include: { event: { select: { id: true, title: true, date: true, isFree: true } } },
    orderBy: { createdAt: "desc" },
  });
}

export interface GuestFrom { id: number | string; first_name: string; last_name?: string; username?: string }

/**
 * Записать гостем. Повторная запись того же Telegram (или того же телефона)
 * возвращает прежнюю, вторую не заводит
 */
export async function registerGuest(eventId: string, from: GuestFrom, phone?: string | null, now = new Date()) {
  const telegramId = String(from.id);
  const digits = phoneDigits(phone);
  return withEventSeats(eventId, async (tx, event) => {
    if (!event.isOpen || !event.isActive || !event.showInBot || event.status === "cancelled" || event.date < now) {
      throw new RegistrationError("Запись на это мероприятие закрыта.");
    }
    const same = await tx.eventGuest.findFirst({
      where: { eventId, OR: [{ telegramId }, ...(digits ? [{ phoneDigits: digits }] : [])] },
    });
    if (same && same.status !== "rejected") {
      // Тот же человек: запомним Telegram, если его записали вручную по телефону
      const guest = same.telegramId ? same : await tx.eventGuest.update({ where: { id: same.id }, data: { telegramId, username: from.username ?? null } });
      return { event, guest, created: false };
    }
    await ensureEventSeats(tx, event);
    const guest = await tx.eventGuest.create({
      data: {
        eventId,
        firstName: from.first_name?.trim() || "Гость",
        lastName: from.last_name?.trim() || null,
        phone: phone?.trim() || null,
        phoneDigits: digits,
        telegramId,
        username: from.username ?? null,
        status: event.isFree ? "paid" : "pending",
        note: "Записался сам через бота",
        addedBy: GUEST_ADDED_BY,
      },
    });
    return { event, guest, created: true };
  });
}

/** Телефон принадлежит резиденту — тогда это не гость, бот найдёт его карточку */
export async function residentByPhone(phone: string) {
  const digits = phoneDigits(phone);
  return digits ? prisma.user.findFirst({ where: { phoneDigits: digits, status: { not: "blocked" } }, select: { id: true } }) : null;
}
