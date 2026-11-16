import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { usesApp } from "@/lib/mobile/presence";

/** Сколько последних сообщений показываем в переписке */
const MESSAGE_LIMIT = 300;

/** Переписка одного диалога — грузится только для открытого чата */
export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("dialogs");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;

  const dialog = await prisma.dialog.findUnique({
    where: { id },
    include: {
      user: { select: { firstName: true, lastName: true, username: true, telegramId: true } },
      _count: { select: { messages: true } },
      messages: { orderBy: { createdAt: "desc" }, take: MESSAGE_LIMIT },
    },
  });

  if (!dialog) return NextResponse.json({ error: "Диалог не найден" }, { status: 404 });

  return NextResponse.json({
    ...dialog,
    // В БД брали последние N с конца — возвращаем в хронологическом порядке
    messages: dialog.messages.reverse(),
    truncated: dialog._count.messages > MESSAGE_LIMIT,
    inApp: await usesApp(dialog.userId),
  });
}
