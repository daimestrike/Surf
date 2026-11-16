import { NextRequest, NextResponse } from "next/server";
import { denyUnlessSection, getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

/**
 * Диалог с резидентом, чтобы написать ему первым.
 *
 * Диалоги появлялись только когда резидент писал сам: поздравить с днём
 * рождения или напомнить о встрече из панели было нельзя. Отдаём последний
 * диалог человека, а если его нет — заводим пустой. Сообщение отправляется
 * обычным ответом (/api/dialogs/reply), со всеми его проверками доставки.
 */
export async function POST(req: NextRequest) {
  const denied = await denyUnlessSection("dialogs");
  if (denied) return denied;
  const session = (await getSession())!;
  const { userId } = await req.json().catch(() => ({}));
  if (!userId || typeof userId !== "string") return NextResponse.json({ error: "Не указан резидент" }, { status: 400 });

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!user) return NextResponse.json({ error: "Резидент не найден" }, { status: 404 });

  const existing = await prisma.dialog.findFirst({ where: { userId }, orderBy: { updatedAt: "desc" }, select: { id: true } });
  if (existing) return NextResponse.json({ id: existing.id, created: false });

  const dialog = await prisma.dialog.create({ data: { userId, status: "manager", adminId: session.id }, select: { id: true } });
  return NextResponse.json({ id: dialog.id, created: true });
}
