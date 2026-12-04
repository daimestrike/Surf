import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { fireTrigger } from "@/lib/broadcast-engine";
import { sendToTelegram } from "@/lib/tg-send";
import { changeRegistrationStatus, RegistrationError } from "@/lib/event-registration";
import { notifyApp } from "@/lib/mobile/notify";

/** Резидент без Telegram ID ещё не подтвердил себя в боте — писать некуда */
async function notifyUser(telegramId: string | null, text: string) {
  if (!telegramId) return { ok: false as const, error: "резидент ещё не подтвердил себя в боте" };
  const res = await sendToTelegram(telegramId, text);
  if (!res.ok) console.error(`[registration] не удалось уведомить ${telegramId}: ${res.error}`);
  return res;
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("events");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const body = await req.json();
  const { status } = body; // "paid" | "rejected"

  // Отметка посещения: отдельное действие, статус записи не трогает
  if (body.attended !== undefined) {
    const attended = body.attended === null ? null : body.attended === true;
    const reg = await prisma.eventRegistration.update({ where: { id }, data: { attended } });
    return NextResponse.json(reg);
  }

  if (!["paid", "pending", "rejected"].includes(status)) {
    return NextResponse.json({ error: "Неизвестный статус записи" }, { status: 400 });
  }
  let result;
  try {
    result = await changeRegistrationStatus(id, status, body.overLimit === true);
  } catch (error) {
    if (!(error instanceof RegistrationError)) throw error;
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  const reg = result.registration;
  if (!result.changed) return NextResponse.json(reg);

  // В приложение — и тем, у кого нет Telegram
  if (status === "paid" || status === "rejected") {
    await notifyApp(reg.user.id, {
      kind: "event",
      title: status === "paid" ? "Участие подтверждено" : "Оплата не подтверждена",
      body: status === "paid" ? `${reg.event.title}. Вы в списке участников, до встречи!` : `${reg.event.title}. Свяжитесь с менеджером, чтобы уточнить детали`,
      link: `event:${reg.event.id}`,
    });
  }

  // Уведомляем пользователя в боте
  if (status === "paid") {
    await notifyUser(
      reg.user.telegramId,
      `✅ <b>Участие подтверждено!</b>\n\n📌 ${reg.event.title}\n\nВы в списке участников. До встречи! 🎉`
    );
    if (reg.user.telegramId) {
      await fireTrigger("on_payment", { telegramId: reg.user.telegramId, firstName: reg.user.firstName });
    }
  } else if (status === "rejected") {
    await notifyUser(
      reg.user.telegramId,
      `❌ <b>Оплата не подтверждена</b>\n\n📌 ${reg.event.title}\n\nСвяжитесь с менеджером для уточнения деталей.`
    );
  }

  return NextResponse.json(reg);
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("events");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;

  const reg = await prisma.eventRegistration.findUnique({
    where: { id },
    include: { user: true, event: true },
  });

  await prisma.eventRegistration.delete({ where: { id } });

  if (reg) {
    await notifyUser(
      reg.user.telegramId,
      `ℹ️ <b>Изменение в записи</b>\n\n📌 ${reg.event.title}\n\nВаша запись на мероприятие была изменена администратором. Менеджер свяжется с вами для уточнения деталей.`
    );
  }

  return NextResponse.json({ ok: true });
}
