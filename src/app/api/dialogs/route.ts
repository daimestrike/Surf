import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { appUserIds } from "@/lib/mobile/presence";

const STATUSES = ["bot", "manager", "needs_manager", "closed"];

/**
 * Список диалогов для левой панели.
 * Отдаём только последнее сообщение каждого диалога: страница опрашивает этот
 * эндпоинт раз в 3 секунды, а полная переписка растёт без ограничений
 * (в одном диалоге уже сотни сообщений). Сама переписка — в /api/dialogs/[id].
 */
export async function GET() {
  const sectionDenied = await denyUnlessSection("dialogs");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const dialogs = await prisma.dialog.findMany({
    include: {
      user: { select: { firstName: true, lastName: true, username: true, telegramId: true } },
      messages: { orderBy: { createdAt: "desc" }, take: 1 },
      _count: { select: { messages: true } },
    },
    orderBy: { updatedAt: "desc" },
  });

  // Отметка «пишет из приложения» — менеджеру видно, куда уйдёт ответ
  const inApp = await appUserIds([...new Set(dialogs.map(d => d.userId))]);
  return NextResponse.json(dialogs.map(d => ({ ...d, inApp: inApp.has(d.userId) })));
}

export async function PATCH(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("dialogs");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, status } = await req.json();
  if (!id) return NextResponse.json({ error: "Не указан диалог" }, { status: 400 });
  // Раньше принималась любая строка — диалог с чужим статусом выпадал из всех фильтров
  if (!STATUSES.includes(status)) {
    return NextResponse.json({ error: `Неизвестный статус диалога: ${status}` }, { status: 400 });
  }

  const existing = await prisma.dialog.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: "Диалог не найден" }, { status: 404 });

  const dialog = await prisma.dialog.update({
    where: { id },
    data: { status, adminId: session.id },
  });

  return NextResponse.json(dialog);
}
