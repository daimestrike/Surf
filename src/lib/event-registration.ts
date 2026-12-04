import { Prisma, type Event } from "@prisma/client";
import { prisma } from "./prisma";
import { hasSeatLimit, seatsLeft } from "./event-input";

export class RegistrationError extends Error {
  /** code "seats" — не хватило мест: панель предложит записать сверх лимита */
  constructor(message: string, public readonly status = 409, public readonly code = "") {
    super(message);
    this.name = "RegistrationError";
  }
}

/** Все операции с местами выполняются под одной блокировкой SQLite,
 * в том числе между отдельными процессами веба и бота. Внутри — только БД,
 * никаких отправок: транзакция может быть повторена при SQLITE_BUSY. */
export async function withEventSeats<T>(
  eventId: string,
  work: (tx: Prisma.TransactionClient, event: Event) => Promise<T>,
  db = prisma
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(async (tx) => {
        // Берём блокировку записи ДО чтения счётчика. Иначе два процесса
        // могут одновременно увидеть последнее свободное место.
        await tx.$executeRaw`UPDATE "Event" SET "id" = "id" WHERE "id" = ${eventId}`;
        const event = await tx.event.findUnique({ where: { id: eventId } });
        if (!event) throw new RegistrationError("Мероприятие не найдено", 404);
        return work(tx, event);
      }, { maxWait: 10_000, timeout: 10_000 });
    } catch (error) {
      const retryable = error instanceof Prisma.PrismaClientKnownRequestError &&
        (["P1008", "P2028", "P2034"].includes(error.code) ||
          (error.code === "P2010" && /busy|locked/i.test(JSON.stringify(error.meta))));
      if (!retryable || attempt >= 3) throw error;
      await new Promise(resolve => setTimeout(resolve, 50 * (attempt + 1)));
    }
  }
}

/**
 * Хватит ли мест. overLimit — менеджер в панели осознанно записывает сверх
 * лимита (на мероприятие на 10 мест записались 10, двое не придут, ещё двое
 * придут без записи): проверку пропускаем. Бот лимит соблюдает всегда
 */
export async function ensureEventSeats(
  tx: Prisma.TransactionClient,
  event: Pick<Event, "id" | "maxParticipants">,
  adding = 1,
  overLimit = false
) {
  if (overLimit || adding <= 0 || !hasSeatLimit(event.maxParticipants)) return;
  const [residents, guests] = await Promise.all([
    tx.eventRegistration.count({ where: { eventId: event.id, status: "paid", walkIn: false } }),
    tx.eventGuest.count({ where: { eventId: event.id, status: "paid", walkIn: false } }),
  ]);
  const left = seatsLeft(event.maxParticipants, residents + guests) ?? 0;
  if (adding > left) {
    throw new RegistrationError(`Мест не хватит: свободно ${left} из ${event.maxParticipants}, требуется ${adding}.`, 409, "seats");
  }
}

/** Одинаковая запись из AI и кнопок. Повтор никогда не отменяет оплату. */
export async function registerForEvent(userId: string, eventId: string, db = prisma) {
  return withEventSeats(eventId, async (tx, event) => {
    const existing = await tx.eventRegistration.findUnique({
      where: { userId_eventId: { userId, eventId } },
    });
    if (existing?.status === "paid") return { event, registration: existing, changed: false };
    if (!event.isActive || !event.showInBot || event.date < new Date()) {
      throw new RegistrationError("Запись на это мероприятие закрыта.");
    }
    if (existing?.status === "pending" && !event.isFree) {
      return { event, registration: existing, changed: false };
    }
    await ensureEventSeats(tx, event);
    const status = event.isFree ? "paid" : "pending";
    const registration = await tx.eventRegistration.upsert({
      where: { userId_eventId: { userId, eventId } },
      update: { status },
      create: { userId, eventId, status },
    });
    return { event, registration, changed: true };
  }, db);
}

export type EventRegistrationResult = Awaited<ReturnType<typeof registerForEvent>>;

/** Подтверждение менеджером или платёжным обработчиком под той же блокировкой. */
export async function changeRegistrationStatus(id: string, status: string, overLimit = false) {
  const ref = await prisma.eventRegistration.findUnique({ where: { id }, select: { eventId: true } });
  if (!ref) throw new RegistrationError("Заявка не найдена", 404);
  return withEventSeats(ref.eventId, async (tx, event) => {
    const current = await tx.eventRegistration.findUnique({ where: { id }, include: { user: true, event: true } });
    if (!current) throw new RegistrationError("Заявка не найдена", 404);
    if (current.status === status) return { registration: current, changed: false };
    if (status === "paid") await ensureEventSeats(tx, event, 1, overLimit);
    const registration = await tx.eventRegistration.update({
      where: { id }, data: { status }, include: { user: true, event: true },
    });
    return { registration, changed: true };
  });
}
