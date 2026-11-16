import { NextRequest, NextResponse } from "next/server";
import { denyUnlessSection } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { sanitizeTelegramHtml, isEmptyHtml } from "@/lib/tg-html";

type Params = { params: Promise<{ id: string }> };

/** Правка шаблона или отметка «вставили» ({ used: true }) — частые поднимаются наверх */
export async function PATCH(req: NextRequest, { params }: Params) {
  const denied = await denyUnlessSection("dialogs");
  if (denied) return denied;
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const found = await prisma.replyTemplate.findUnique({ where: { id }, select: { id: true } });
  if (!found) return NextResponse.json({ error: "Шаблон не найден" }, { status: 404 });

  if (body.used === true) {
    await prisma.replyTemplate.update({ where: { id }, data: { uses: { increment: 1 } } });
    return NextResponse.json({ ok: true });
  }

  const data: { title?: string; text?: string } = {};
  if (body.title !== undefined) {
    const title = String(body.title).trim().slice(0, 80);
    if (!title) return NextResponse.json({ error: "Назовите шаблон" }, { status: 400 });
    data.title = title;
  }
  if (body.text !== undefined) {
    const text = sanitizeTelegramHtml(String(body.text));
    if (isEmptyHtml(text)) return NextResponse.json({ error: "Напишите текст шаблона" }, { status: 400 });
    data.text = text;
  }
  return NextResponse.json(await prisma.replyTemplate.update({ where: { id }, data }));
}

export async function DELETE(_: NextRequest, { params }: Params) {
  const denied = await denyUnlessSection("dialogs");
  if (denied) return denied;
  const { id } = await params;
  await prisma.replyTemplate.deleteMany({ where: { id } });
  return NextResponse.json({ ok: true });
}
