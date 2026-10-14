import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { denyUnlessSuperAdmin, getSession } from "@/lib/auth";
import { adminNameOf } from "@/lib/admin-name";

/** Опросы — список с цифрами отклика. Раздел супер-админа */
export async function GET() {
  const denied = await denyUnlessSuperAdmin("Опросы");
  if (denied) return denied;
  const surveys = await prisma.survey.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      _count: { select: { questions: true } },
      responses: { select: { status: true, _count: { select: { answers: true } } } },
    },
  });
  const events = await prisma.event.findMany({
    where: { id: { in: surveys.map(s => s.eventId).filter(Boolean) as string[] } },
    select: { id: true, title: true, date: true },
  });
  return NextResponse.json(surveys.map(({ responses, ...s }) => ({
    ...s,
    event: events.find(e => e.id === s.eventId) ?? null,
    sent: responses.filter(r => r.status !== "failed").length,
    answered: responses.filter(r => r._count.answers > 0).length,
    completed: responses.filter(r => r.status === "completed").length,
  })));
}

/**
 * Новый опрос — черновик. С мероприятием сразу получает название и
 * аудиторию «участники»; вопросы задаются в конструкторе или ИИ
 */
export async function POST(req: NextRequest) {
  const denied = await denyUnlessSuperAdmin("Опросы");
  if (denied) return denied;
  const session = await getSession();
  const b = await req.json().catch(() => ({}));
  const eventId = b.eventId ? String(b.eventId) : null;
  const event = eventId ? await prisma.event.findUnique({ where: { id: eventId }, select: { id: true, title: true } }) : null;
  if (eventId && !event) return NextResponse.json({ error: "Мероприятие не найдено" }, { status: 404 });
  const survey = await prisma.survey.create({
    data: {
      title: String(b.title ?? "").trim().slice(0, 120) || (event ? `Как прошло «${event.title}»?` : "Новый опрос"),
      intro: event ? "Пара вопросов о встрече — займёт минуту. Ответы помогут сделать следующие мероприятия лучше." : "",
      eventId: event?.id ?? null,
      audience: event ? "event" : "all",
      createdBy: await adminNameOf(session),
    },
  });
  return NextResponse.json(survey, { status: 201 });
}
