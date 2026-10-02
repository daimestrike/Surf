import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { emptyToNull } from "@/lib/user-input";

/**
 * Резиденты для блока «Люди» — витрина клуба для холодной аудитории.
 *
 * Держим отдельно от карточек резидентов: здесь только то, что человек согласился
 * показывать посторонним, и формулировки пишет менеджер, а не берёт из анкеты.
 */
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const botId = req.nextUrl.searchParams.get("botId") ?? "";
  if (!botId) return NextResponse.json({ error: "Не указан бот" }, { status: 400 });

  const people = await prisma.presalePerson.findMany({
    where: { botId },
    orderBy: [{ order: "asc" }, { createdAt: "asc" }],
  });
  return NextResponse.json(people);
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const botId = String(body.botId ?? "").trim();
  const name = String(body.name ?? "").trim();
  if (!botId) return NextResponse.json({ error: "Не указан бот" }, { status: 400 });
  if (!name) return NextResponse.json({ error: "Укажите имя" }, { status: 400 });

  const last = await prisma.presalePerson.findFirst({
    where: { botId }, orderBy: { order: "desc" }, select: { order: true },
  });

  const person = await prisma.presalePerson.create({
    data: {
      botId, name,
      field: String(body.field ?? "").trim(),
      role: String(body.role ?? "").trim(),
      scale: String(body.scale ?? "").trim(),
      competence: String(body.competence ?? "").trim(),
      useful: String(body.useful ?? "").trim(),
      photoUrl: emptyToNull(body.photoUrl),
      order: (last?.order ?? 0) + 1,
    },
  });
  return NextResponse.json(person, { status: 201 });
}
