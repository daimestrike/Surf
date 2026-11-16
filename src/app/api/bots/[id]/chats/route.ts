import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession, denyUnlessSuperAdmin } from "@/lib/auth";

/**
 * Чаты бота-ловца: где он сидит, видит ли все сообщения и сколько заявок
 * оттуда пришло. Видеть может любой админ, включать и выключать — супер-админ,
 * как и остальные настройки ботов
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const bot = await prisma.bot.findUnique({ where: { id }, select: { canReadAllGroups: true } });
  if (!bot) return NextResponse.json({ error: "Бот не найден" }, { status: 404 });

  const chats = await prisma.catcherChat.findMany({ where: { botId: id }, orderBy: [{ isActive: "desc" }, { title: "asc" }] });
  const counts = await prisma.lead.groupBy({
    by: ["chatTitle"],
    where: { chatTitle: { in: chats.map(c => c.title) } },
    _count: { _all: true },
  });
  const byTitle = new Map(counts.map(c => [c.chatTitle, c._count._all]));
  return NextResponse.json({
    canReadAllGroups: bot.canReadAllGroups,
    chats: chats.map(c => ({ ...c, leads: byTitle.get(c.title) ?? 0 })),
  });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await denyUnlessSuperAdmin("Настройка ловца заявок");
  if (denied) return denied;
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  if (typeof body.chatId !== "string" || typeof body.enabled !== "boolean") {
    return NextResponse.json({ error: "Нужны chatId и enabled" }, { status: 400 });
  }
  const chat = await prisma.catcherChat.findUnique({ where: { botId_chatId: { botId: id, chatId: body.chatId } } });
  if (!chat) return NextResponse.json({ error: "Чат не найден" }, { status: 404 });
  const updated = await prisma.catcherChat.update({ where: { id: chat.id }, data: { enabled: body.enabled } });
  return NextResponse.json(updated);
}
