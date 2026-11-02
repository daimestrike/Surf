import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

/** Новая колонка — в конец доски */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("tasks");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const b = await req.json().catch(() => ({}));
  const name = String(b.name ?? "").trim().slice(0, 60);
  if (!name) return NextResponse.json({ error: "Назовите колонку" }, { status: 400 });
  const board = await prisma.taskBoard.findUnique({ where: { id }, select: { id: true } });
  if (!board) return NextResponse.json({ error: "Доска не найдена" }, { status: 404 });
  const last = await prisma.taskColumn.findFirst({ where: { boardId: id }, orderBy: { order: "desc" }, select: { order: true } });
  const column = await prisma.taskColumn.create({ data: { boardId: id, name, isDone: b.isDone === true, order: (last?.order ?? -1) + 1 } });
  return NextResponse.json(column, { status: 201 });
}
