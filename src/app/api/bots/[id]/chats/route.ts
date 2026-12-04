import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession, denyUnlessSuperAdmin } from "@/lib/auth";
import { MAX_RULES, parseStopWords, rulesMessage } from "@/lib/chat-moderation";
import { sendPinnedToTelegram } from "@/lib/tg-send";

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
  // Что бот удалил за неделю — по чатам и последние случаи списком
  const weekAgo = new Date(Date.now() - 7 * 86_400_000);
  const removed = await prisma.catcherIncident.groupBy({
    by: ["chatId"],
    where: { botId: id, createdAt: { gte: weekAgo } },
    _count: { _all: true },
  });
  const removedByChat = new Map(removed.map(r => [r.chatId, r._count._all]));
  const incidents = await prisma.catcherIncident.findMany({
    where: { botId: id }, orderBy: { createdAt: "desc" }, take: 50,
  });
  return NextResponse.json({
    canReadAllGroups: bot.canReadAllGroups,
    chats: chats.map(c => ({ ...c, leads: byTitle.get(c.title) ?? 0, incidentsWeek: removedByChat.get(c.chatId) ?? 0 })),
    incidents,
  });
}

/** Что можно поменять у чата из панели */
const BOOL_FIELDS = ["enabled", "moderate", "rulesOnJoin", "notifyIncidents"] as const;

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await denyUnlessSuperAdmin("Настройка ловца заявок");
  if (denied) return denied;
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  if (typeof body.chatId !== "string") return NextResponse.json({ error: "Нужен chatId" }, { status: 400 });

  const data: Record<string, boolean | string> = {};
  for (const f of BOOL_FIELDS) {
    if (body[f] === undefined) continue;
    if (typeof body[f] !== "boolean") return NextResponse.json({ error: `${f}: нужно да или нет` }, { status: 400 });
    data[f] = body[f];
  }
  if (body.stopWords !== undefined) {
    if (typeof body.stopWords !== "string") return NextResponse.json({ error: "Стоп-слова — строкой" }, { status: 400 });
    // Храним уже разобранными: что сохранилось, то и ловится
    data.stopWords = parseStopWords(body.stopWords).join(", ");
  }
  if (body.rules !== undefined) {
    if (typeof body.rules !== "string") return NextResponse.json({ error: "Правила — строкой" }, { status: 400 });
    const rules = body.rules.trim();
    if (rules.length > MAX_RULES) return NextResponse.json({ error: `Правила длиннее ${MAX_RULES} символов — Telegram не примет одним сообщением` }, { status: 400 });
    data.rules = rules;
  }
  if (!Object.keys(data).length) return NextResponse.json({ error: "Нечего сохранять" }, { status: 400 });

  const chat = await prisma.catcherChat.findUnique({ where: { botId_chatId: { botId: id, chatId: body.chatId } } });
  if (!chat) return NextResponse.json({ error: "Чат не найден" }, { status: 404 });
  const next = { ...chat, ...data };
  if (next.rulesOnJoin && !String(next.rules).trim()) {
    return NextResponse.json({ error: "Чтобы показывать правила новичкам, сначала впишите правила" }, { status: 400 });
  }
  const updated = await prisma.catcherChat.update({ where: { id: chat.id }, data });
  return NextResponse.json(updated);
}

/**
 * Опубликовать правила в чат и закрепить. Пишет в группу — поэтому только по
 * кнопке супер-админа и только сохранённые правила
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await denyUnlessSuperAdmin("Публикация правил чата");
  if (denied) return denied;
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  if (body.action !== "publish_rules" || typeof body.chatId !== "string") {
    return NextResponse.json({ error: "Нужны action=publish_rules и chatId" }, { status: 400 });
  }
  const chat = await prisma.catcherChat.findUnique({ where: { botId_chatId: { botId: id, chatId: body.chatId } } });
  if (!chat) return NextResponse.json({ error: "Чат не найден" }, { status: 404 });
  if (!chat.isActive) return NextResponse.json({ error: "Бота в этом чате уже нет" }, { status: 400 });
  if (!chat.rules.trim()) return NextResponse.json({ error: "Сначала впишите и сохраните правила" }, { status: 400 });
  const result = await sendPinnedToTelegram(chat.chatId, rulesMessage(chat.rules), id, body.pin !== false);
  if (!result.ok) return NextResponse.json({ error: result.error || "Telegram не принял сообщение" }, { status: 502 });
  return NextResponse.json({ ok: true, warning: result.warning });
}
