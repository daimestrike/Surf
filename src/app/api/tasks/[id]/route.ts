import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { notifyTaskAssignee, taskScope } from "@/lib/tasks";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const before = await prisma.task.findUnique({ where: { id }, select: { assigneeId: true } });
  if (!before) return NextResponse.json({ error: "Задача не найдена" }, { status: 404 });
  const scope = await taskScope(session);
  if (!scope.all && before.assigneeId !== scope.staff?.id) return NextResponse.json({ error: "Это не ваша задача" }, { status: 403 });
  const b = await req.json().catch(() => ({}));
  const data: Record<string, unknown> = {};
  if (typeof b.done === "boolean") data.doneAt = b.done ? new Date() : null;
  if (typeof b.title === "string" && b.title.trim()) data.title = b.title.trim();
  if (typeof b.message === "string") data.message = b.message.trim();
  if (b.dueAt !== undefined) data.dueAt = b.dueAt ? new Date(b.dueAt) : null;
  // Передавать задачи другим может только супер-админ
  if (b.assigneeId !== undefined && scope.all) data.assigneeId = b.assigneeId ? String(b.assigneeId) : null;
  const task = await prisma.task.update({ where: { id }, data });
  // Передали другому сотруднику — он узнаёт об этом в Telegram, как и о заявке
  if (task.assigneeId && task.assigneeId !== before.assigneeId && !task.doneAt) await notifyTaskAssignee(task.id, session);
  return NextResponse.json(task);
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const scope = await taskScope(session);
  if (!scope.all) return NextResponse.json({ error: "Удаление задач доступно только супер-администратору" }, { status: 403 });
  const { id } = await params;
  await prisma.task.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
