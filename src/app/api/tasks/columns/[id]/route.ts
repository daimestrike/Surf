import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { deleteColumn } from "@/lib/task-board";

/**
 * Колонка: переименовать, отметить «здесь выполненные», сдвинуть влево или
 * вправо (dir = -1 / 1 — меняется местами с соседкой)
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("tasks");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const b = await req.json().catch(() => ({}));
  const column = await prisma.taskColumn.findUnique({ where: { id } });
  if (!column) return NextResponse.json({ error: "Колонка не найдена" }, { status: 404 });

  if (b.dir === -1 || b.dir === 1) {
    const all = await prisma.taskColumn.findMany({ where: { boardId: column.boardId }, orderBy: { order: "asc" } });
    const i = all.findIndex(c => c.id === id);
    const j = i + b.dir;
    if (j >= 0 && j < all.length) {
      [all[i], all[j]] = [all[j], all[i]];
      await prisma.$transaction(all.map((c, order) => prisma.taskColumn.update({ where: { id: c.id }, data: { order } })));
    }
    return NextResponse.json({ ok: true });
  }

  const data: { name?: string; isDone?: boolean } = {};
  if (typeof b.name === "string") {
    const name = b.name.trim().slice(0, 60);
    if (!name) return NextResponse.json({ error: "Назовите колонку" }, { status: 400 });
    data.name = name;
  }
  if (typeof b.isDone === "boolean") data.isDone = b.isDone;
  const updated = await prisma.taskColumn.update({ where: { id }, data });
  // Колонка стала «готово» или перестала быть ею — отметки карточек в ней следуют за ней
  if (data.isDone !== undefined && data.isDone !== column.isDone) {
    await prisma.task.updateMany({ where: { columnId: id }, data: { doneAt: data.isDone ? new Date() : null } });
  }
  return NextResponse.json(updated);
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("tasks");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  try { await deleteColumn(id); } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }
  return NextResponse.json({ ok: true });
}
