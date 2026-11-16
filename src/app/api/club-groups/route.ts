import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { staffSelect, staffRef } from "@/lib/staff";

const KINDS = ["mastermind", "city", "special"];

/** Группы клуба с составом */
export async function GET() {
  const sectionDenied = await denyUnlessSection("club_groups");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const groups = await prisma.clubGroup.findMany({
    orderBy: [{ order: "asc" }, { name: "asc" }],
    include: {
      curator: { select: staffSelect },
      memberships: {
        where: { to: null },
        include: { user: { select: { id: true, firstName: true, lastName: true, username: true, phone: true, stage: true, paidUntil: true, bizField: true, telegramId: true, tariffId: true, tariff: { select: { price: true } } } } },
        orderBy: { from: "asc" },
      },
      events: { where: { isActive: true, date: { gte: new Date() } }, orderBy: { date: "asc" }, take: 3, select: { id: true, title: true, date: true } },
    },
  });
  const chats = await prisma.telegramGroup.findMany({ where: { isActive: true }, select: { chatId: true, title: true } });
  return NextResponse.json({ groups: groups.map(g => ({ ...g, curator: staffRef(g.curator) })), chats });
}

export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("club_groups");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  const name = String(b.name ?? "").trim();
  if (!name) return NextResponse.json({ error: "Укажите название группы" }, { status: 400 });
  const last = await prisma.clubGroup.findFirst({ orderBy: { order: "desc" }, select: { order: true } });
  const g = await prisma.clubGroup.create({
    data: {
      name,
      kind: KINDS.includes(b.kind) ? b.kind : "mastermind",
      city: String(b.city ?? "").trim(),
      description: String(b.description ?? "").trim(),
      curatorId: b.curatorId ? String(b.curatorId) : null,
      telegramChatId: b.telegramChatId ? String(b.telegramChatId) : null,
      calendarTag: String(b.calendarTag ?? "").trim(),
      order: (last?.order ?? 0) + 1,
    },
  });
  return NextResponse.json(g, { status: 201 });
}
