import { prisma } from "@/lib/prisma";
import type { Resident } from "./auth";

/**
 * Мероприятия резидента для календаря телефона: на что записан (оплачено
 * или ждёт оплаты). Приложение по этому списку заводит, двигает и убирает
 * события в своём календаре «Квантум»: перенесли — сдвинется, отменили или
 * запись снята — исчезнет.
 */
export async function myEvents(u: Resident) {
  const regs = await prisma.eventRegistration.findMany({
    where: {
      userId: u.id, status: { in: ["paid", "pending"] },
      // Недавние прошедшие оставляем: событие не должно пропадать из календаря на следующий день
      event: { date: { gte: new Date(Date.now() - 30 * 86_400_000) }, isActive: true },
    },
    include: { event: { select: { id: true, title: true, date: true, location: true, description: true, status: true } } },
    orderBy: { event: { date: "asc" } },
  });
  return regs
    .filter(r => r.event.status !== "cancelled")
    .map(r => ({
      id: r.event.id,
      title: r.event.title,
      start: r.event.date.toISOString(),
      // Длительность в панели не задаётся — два часа, как обычная встреча клуба
      durationMinutes: 120,
      location: r.event.location ?? "",
      description: (r.event.description ?? "").replace(/<[^>]+>/g, "").slice(0, 1500),
      confirmed: r.status === "paid",
    }));
}
