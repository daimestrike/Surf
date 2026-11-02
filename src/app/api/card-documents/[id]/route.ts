import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { existsSync } from "fs";
import path from "path";
import { prisma } from "@/lib/prisma";
import { uploadPath } from "@/lib/uploads";
import { sendDocumentToTelegram } from "@/lib/tg-send";
import { isDocKind, docKindLabel, unlinkIfOrphan } from "@/lib/documents";

/** PATCH {title?, kind?, note?} — поправить описание документа */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const doc = await prisma.document.findUnique({ where: { id } });
  if (!doc) return NextResponse.json({ error: "Документ не найден" }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  const data: { title?: string; kind?: string; note?: string } = {};
  if (body.title !== undefined) {
    const title = String(body.title).trim().slice(0, 200);
    if (!title) return NextResponse.json({ error: "Название не может быть пустым" }, { status: 400 });
    data.title = title;
  }
  if (body.kind !== undefined) {
    if (!isDocKind(body.kind)) return NextResponse.json({ error: "Неизвестный вид документа" }, { status: 400 });
    data.kind = body.kind;
  }
  if (body.note !== undefined) data.note = String(body.note).trim().slice(0, 1000);

  return NextResponse.json(await prisma.document.update({ where: { id }, data }));
}

/**
 * POST {action: "send"} — отправить документ человеку в Telegram.
 * Резиденту — клубным ботом, заявке — ботом, через который она пришла.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const doc = await prisma.document.findUnique({
    where: { id },
    include: { user: { select: { telegramId: true } }, lead: { select: { telegramId: true, botId: true } } },
  });
  if (!doc) return NextResponse.json({ error: "Документ не найден" }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  if (body.action !== "send") return NextResponse.json({ error: "Неизвестное действие" }, { status: 400 });

  // Резидент важнее заявки: после входа в клуб с человеком говорит клубный бот
  const chatId = doc.user?.telegramId ?? doc.lead?.telegramId ?? null;
  const botId = doc.user?.telegramId ? "" : doc.lead?.botId ?? "";
  if (!chatId) return NextResponse.json({ error: "Человек не заходил в бота — отправить некуда. Документ хранится в карточке" }, { status: 400 });

  const full = uploadPath(doc.file, "documents");
  if (!full || !existsSync(full)) return NextResponse.json({ error: "Файл не найден на диске" }, { status: 404 });

  const caption = `📄 <b>${doc.title}</b>${doc.note ? `\n\n${doc.note}` : ""}`;
  const filename = doc.originalName || `${docKindLabel(doc.kind)}${path.extname(full)}`;
  const r = await sendDocumentToTelegram(chatId, { path: full, filename }, caption, botId);
  if (!r.ok) return NextResponse.json({ error: r.error ?? "Telegram не принял документ" }, { status: 502 });

  return NextResponse.json(await prisma.document.update({ where: { id }, data: { sentAt: new Date() } }));
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const doc = await prisma.document.findUnique({ where: { id } });
  if (!doc) return NextResponse.json({ error: "Документ не найден" }, { status: 404 });

  await prisma.document.delete({ where: { id } });
  await unlinkIfOrphan(doc.file);
  return NextResponse.json({ ok: true });
}
