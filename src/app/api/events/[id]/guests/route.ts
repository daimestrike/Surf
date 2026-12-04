import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { emptyToNull } from "@/lib/user-input";
import { phoneDigits } from "@/lib/invite";
import { withEventSeats, ensureEventSeats, RegistrationError } from "@/lib/event-registration";

/**
 * Гость мероприятия — человек, которого нет ни в боте, ни в списке резидентов.
 *
 * Друг резидента, партнёр, приглашённый спикер: раньше такого было некуда
 * записать, и он либо не попадал в список вовсе, либо ему заводили карточку
 * резидента — после чего он получал клубные рассылки и лез в подбор пар.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("events");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id: eventId } = await params;

  const body = await req.json().catch(() => ({}));
  const firstName = String(body.firstName ?? "").trim();
  if (!firstName) return NextResponse.json({ error: "Укажите имя гостя" }, { status: 400 });

  // Пришёл без записи — сразу «был», места не занимает
  const walkIn = body.walkIn === true;
  const status = walkIn ? "paid" : body.status === "pending" ? "pending" : "paid";
  const phone = emptyToNull(body.phone);
  const digits = phoneDigits(phone);

  if (digits) {
    // Номер уже есть у резидента — значит, это не гость. Записывать его гостем
    // означало бы вести два списка на одного человека
    const resident = await prisma.user.findFirst({ where: { phoneDigits: digits } });
    if (resident) {
      return NextResponse.json(
        {
          error:
            `Этот телефон принадлежит резиденту: ${resident.firstName} ${resident.lastName ?? ""}`.trim() +
            `. Запишите его из списка резидентов — так у человека останется одна карточка.`,
          residentId: resident.id,
        },
        { status: 409 }
      );
    }

    const twice = await prisma.eventGuest.findFirst({ where: { eventId, phoneDigits: digits } });
    // Гость записывался, а его внесли в «без записи» — это не без записи: отмечаем «был»
    if (twice && walkIn) {
      return NextResponse.json({ ...await prisma.eventGuest.update({ where: { id: twice.id }, data: { status: "paid", attended: true } }), registeredBefore: true });
    }
    if (twice) {
      return NextResponse.json(
        { error: `Гость с этим телефоном уже записан: ${twice.firstName} ${twice.lastName ?? ""}`.trim() },
        { status: 409 }
      );
    }
  }

  const admin = await prisma.admin.findUnique({ where: { id: session.id }, select: { name: true } });

  let guest;
  try {
    guest = await withEventSeats(eventId, async (tx, event) => {
      if (status === "paid" && !walkIn) await ensureEventSeats(tx, event, 1, body.overLimit === true);
      return tx.eventGuest.create({
        data: {
          eventId,
          firstName,
          lastName: emptyToNull(body.lastName),
          phone,
          phoneDigits: digits,
          note: String(body.note ?? "").trim(),
          status,
          ...(walkIn ? { walkIn: true, attended: true } : {}),
          addedBy: admin?.name ?? "",
        },
      });
    });
  } catch (error) {
    if (!(error instanceof RegistrationError)) throw error;
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }

  return NextResponse.json(guest);
}
