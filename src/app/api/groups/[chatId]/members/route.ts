import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET(
  _: NextRequest,
  { params }: { params: Promise<{ chatId: string }> }
) {
  const sectionDenied = await denyUnlessSection("groups");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { chatId } = await params;

  const members = await prisma.groupMember.findMany({
    where: { chatId: decodeURIComponent(chatId) },
    orderBy: { seenAt: "desc" },
  });

  // Обогащаем данными резидентов
  const result = await Promise.all(members.map(async m => {
    const user = m.userId ? await prisma.user.findUnique({ where: { id: m.userId } }) : null;
    return { ...m, resident: user };
  }));

  return NextResponse.json(result);
}

/** Добавить участника группы как резидента */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ chatId: string }> }
) {
  const sectionDenied = await denyUnlessSection("groups");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { chatId } = await params;
  const { telegramId } = await req.json();

  const member = await prisma.groupMember.findUnique({
    where: { chatId_telegramId: { chatId: decodeURIComponent(chatId), telegramId } },
  });

  if (!member) return NextResponse.json({ error: "Участник не найден" }, { status: 404 });

  // Человек уже в клубе — раньше здесь всё обрывалось ошибкой, и строка навсегда
  // оставалась непривязанной. Теперь просто связываем участника с его карточкой.
  const existing = await prisma.user.findUnique({ where: { telegramId } });
  if (existing) {
    await prisma.groupMember.update({
      where: { chatId_telegramId: { chatId: decodeURIComponent(chatId), telegramId } },
      data: { userId: existing.id },
    });
    return NextResponse.json({ user: existing, duplicates: [], alreadyResident: true });
  }

  // Проверка дублей
  const dupes = await prisma.user.findMany({
    where: {
      OR: [
        member.username ? { username: member.username } : {},
        { firstName: member.firstName, lastName: member.lastName || null },
      ].filter(o => Object.keys(o).length > 0),
      telegramId: { not: telegramId },
    },
  });

  const newUser = await prisma.user.create({
    data: {
      telegramId,
      firstName: member.firstName,
      lastName: member.lastName,
      username: member.username,
      source: "bot_group",
      isDuplicate: dupes.length > 0,
      duplicateOfId: dupes[0]?.id,
    },
  });

  await prisma.groupMember.update({
    where: { chatId_telegramId: { chatId: decodeURIComponent(chatId), telegramId } },
    data: { userId: newUser.id },
  });

  return NextResponse.json({ user: newUser, duplicates: dupes });
}
