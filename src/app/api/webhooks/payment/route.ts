import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { changeRegistrationStatus, RegistrationError } from "@/lib/event-registration";
import { fireTrigger } from "@/lib/broadcast-engine";

export async function POST(req: NextRequest) {
  const body = await req.json();

  // Универсальный обработчик вебхуков платёжных систем (ЮKassa, Точка, СБП)
  const { object, type } = body;

  if (type === "notification" && object?.status === "succeeded") {
    const externalId = object.id || object.payment_id;
    const payment = await prisma.payment.findUnique({ where: { externalId } });

    if (payment) {
      // Расчетный счет Альфа-Бизнес сверяется только по выписке с mTLS/OAuth.
      // Универсальное уведомление не является подтверждением этой оплаты.
      if (payment.provider === "alfa_business") return NextResponse.json({ ok: true });
      await prisma.payment.update({
        where: { externalId },
        data: { status: "success" },
      });

      // Триггерные рассылки «после подтверждения платежа»
      const payer = await prisma.user.findUnique({
        where: { id: payment.userId },
        select: { telegramId: true, firstName: true },
      });
      if (payer?.telegramId) await fireTrigger("on_payment", { telegramId: payer.telegramId, firstName: payer.firstName });

      if (payment.eventId) {
        const registration = await prisma.eventRegistration.findFirst({
          where: { userId: payment.userId, eventId: payment.eventId },
        });

        if (registration) {
          try {
            await changeRegistrationStatus(registration.id, "paid");
          } catch (error) {
            if (!(error instanceof RegistrationError)) throw error;
            return NextResponse.json({ error: error.message }, { status: error.status });
          }

          // Отправить ссылку на календарь через бот (заглушка)
          const event = await prisma.event.findUnique({ where: { id: payment.eventId } });
          if (event?.calendarLink) {
            // TODO: bot.telegram.sendMessage(user.telegramId, `Вы записаны! Ссылка: ${event.calendarLink}`)
            console.log(`Payment confirmed for event ${payment.eventId}, user ${payment.userId}`);
          }
        }
      }
    }
  }

  return NextResponse.json({ ok: true });
}
