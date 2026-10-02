import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { staffSelect, staffRef } from "@/lib/staff";
import { notifyTaskAssignee, taskScope } from "@/lib/tasks";

/**
 * Задачи: по резиденту/заявке, по сотруднику или все открытые.
 * Раздел «Задачи» ходит сюда с ?forWhom=manager — напоминания, которые
 * отправляет бот резиденту (forWhom=resident), сотруднику делать не надо.
 */
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const q = req.nextUrl.searchParams;
  const scope = await taskScope(session);
  // ?scope=1 — странице нужно знать, кто смотрит, до загрузки списка
  if (q.get("scope") === "1") return NextResponse.json(scope);
  if (!scope.all && !scope.staff) return NextResponse.json([]);
  const where: Record<string, unknown> = {};
  if (q.get("userId")) where.userId = q.get("userId");
  if (q.get("leadId")) where.leadId = q.get("leadId");
  if (q.get("open") === "1") where.doneAt = null;
  if (q.get("forWhom")) where.forWhom = q.get("forWhom");
  // assigneeId=none — общие задачи, у которых ответственного ещё нет
  const assignee = q.get("assigneeId");
  if (!scope.all) where.assigneeId = scope.staff!.id;
  else if (assignee === "none") where.assigneeId = null;
  else if (assignee) where.assigneeId = assignee;
  const tasks = await prisma.task.findMany({
    where,
    orderBy: [{ doneAt: "asc" }, { dueAt: "asc" }],
    include: {
      user: { select: { id: true, firstName: true, lastName: true, stage: true } },
      lead: { select: { id: true, firstName: true, lastName: true, status: true } },
      assignee: { select: staffSelect },
    },
    take: 500,
  });
  return NextResponse.json(tasks.map(t => ({ ...t, assignee: staffRef(t.assignee) })));
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  const title = String(b.title ?? "").trim();
  if (!title) return NextResponse.json({ error: "Укажите задачу" }, { status: 400 });
  const dueAt = b.dueAt ? new Date(b.dueAt) : null;
  const scope = await taskScope(session);
  if (!scope.all && !scope.staff) return NextResponse.json({ error: "Ваш аккаунт не привязан к сотруднику — попросите супер-админа" }, { status: 403 });
  // Ассистент ставит задачи только себе
  const assigneeId = scope.all ? (b.assigneeId ? String(b.assigneeId) : null) : scope.staff!.id;
  const task = await prisma.task.create({
    data: {
      title,
      message: typeof b.message === "string" ? b.message.trim() : "",
      // Задача может быть и без человека: «заказать мерч», «обновить презентацию»
      userId: b.userId ? String(b.userId) : null,
      leadId: b.leadId ? String(b.leadId) : null,
      // Без явного ответственного задача остаётся общей: аккаунт панели — не сотрудник
      assigneeId,
      kind: "custom",
      forWhom: "manager",
      dueAt: dueAt && !isNaN(dueAt.getTime()) ? dueAt : null,
    },
  });
  if (task.assigneeId && scope.all) await notifyTaskAssignee(task.id, session);
  return NextResponse.json(task, { status: 201 });
}
