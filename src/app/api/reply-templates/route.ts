import { NextRequest, NextResponse } from "next/server";
import { denyUnlessSection, getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { sanitizeTelegramHtml, isEmptyHtml } from "@/lib/tg-html";
import { DEFAULT_TEMPLATES } from "@/lib/reply-templates";
import { formatMsk } from "@/lib/msk";
import { publicBase } from "@/lib/mobile/card";
import { ANDROID_PAGE } from "@/lib/android-app";

/** Шаблоны и то, что в них подставляется: имя менеджера и ближайшее мероприятие */
export async function GET(req: NextRequest) {
  const denied = await denyUnlessSection("dialogs");
  if (denied) return denied;
  const session = (await getSession())!;
  const [templates, admin, next] = await Promise.all([
    prisma.replyTemplate.findMany({ orderBy: [{ uses: "desc" }, { title: "asc" }] }),
    prisma.admin.findUnique({ where: { id: session.id }, select: { name: true } }),
    prisma.event.findFirst({
      where: { isActive: true, status: { not: "cancelled" }, date: { gte: new Date() } },
      orderBy: { date: "asc" },
      select: { title: true, date: true },
    }),
  ]);
  const when = next ? formatMsk(next.date, { day: "numeric", month: "long", year: undefined }).replace(",", " в") : "";
  return NextResponse.json({
    templates,
    context: {
      // Первое слово: «Ангелина», а не «Ангелина Смолянова» — так пишут в чате
      manager: (admin?.name ?? "").trim().split(/\s+/)[0] || "",
      nextEvent: next ? `«${next.title}» ${when}` : "",
      appUrl: `${publicBase(req)}${ANDROID_PAGE}`,
    },
  });
}

/** Новый шаблон или стартовый набор ({ defaults: true }) */
export async function POST(req: NextRequest) {
  const denied = await denyUnlessSection("dialogs");
  if (denied) return denied;
  const session = (await getSession())!;
  const body = await req.json().catch(() => ({}));

  if (body.defaults === true) {
    const have = new Set((await prisma.replyTemplate.findMany({ select: { title: true } })).map(t => t.title));
    const add = DEFAULT_TEMPLATES.filter(t => !have.has(t.title));
    for (const t of add) await prisma.replyTemplate.create({ data: { ...t, createdBy: session.email } });
    return NextResponse.json({ added: add.length });
  }

  const title = String(body.title ?? "").trim().slice(0, 80);
  const text = sanitizeTelegramHtml(String(body.text ?? ""));
  if (!title) return NextResponse.json({ error: "Назовите шаблон" }, { status: 400 });
  if (isEmptyHtml(text)) return NextResponse.json({ error: "Напишите текст шаблона" }, { status: 400 });
  const created = await prisma.replyTemplate.create({ data: { title, text, createdBy: session.email } });
  return NextResponse.json(created, { status: 201 });
}
