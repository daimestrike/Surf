import { prisma } from "./prisma";

/**
 * Занятые места на мероприятии.
 *
 * Место занимают не только резиденты: гость, записанный вручную, сидит на том же
 * стуле. Пока счёт шёл по одним записям резидентов, гости были невидимы для
 * лимита — бот показывал свободные места, которых нет.
 *
 * Пришедшие без записи (walkIn) места не занимают: их вносят по факту,
 * когда мероприятие уже идёт.
 *
 * Здесь два способа посчитать одно и то же: по уже загруженному мероприятию
 * (когда списки пришли вместе с ним) и запросом в базу.
 */

/** Что нужно включить в запрос, чтобы `takenSeats` посчитал верно */
export const seatsInclude = {
  registrations: { where: { status: "paid", walkIn: false } },
  guests: { where: { status: "paid", walkIn: false } },
} as const;

/**
 * Считает по спискам, уже загруженным с мероприятием. Списки должны быть
 * отфильтрованы по статусу «paid» — см. `seatsInclude`.
 */
export function takenSeats(event: { registrations: unknown[]; guests?: unknown[] }): number {
  return event.registrations.length + (event.guests?.length ?? 0);
}

/** То же самое, но запросом — там, где мероприятие целиком не загружали */
export async function countTakenSeats(eventId: string): Promise<number> {
  const [regs, guests] = await Promise.all([
    prisma.eventRegistration.count({ where: { eventId, status: "paid", walkIn: false } }),
    prisma.eventGuest.count({ where: { eventId, status: "paid", walkIn: false } }),
  ]);
  return regs + guests;
}
