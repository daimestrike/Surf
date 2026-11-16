import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { adminNameOf } from "@/lib/admin-name";
import { staffSelect, staffRef } from "@/lib/staff";
import { notifyTaskAssignee, taskScope } from "@/lib/tasks";
import { addMembers, canTouch, mentionedStaff, moveTask, notifyMentioned, parseDue, parsePriority } from "@/lib/task-board";
import { unlinkTaskFiles } from "@/lib/task-files";

const personSelect = { id: true, firstName: true, lastName: true } as const;

/** Задача целиком: описание, участники, файлы и обсуждение */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("tasks");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const scope = await taskScope(session);
  if (!(await canTouch(scope, id))) return NextResponse.json({ error: "Задача не найдена или недоступна" }, { status: 404 });
  const t = await prisma.task.findUnique({
    where: { id },
    include: {
      user: { select: { ...personSelect, stage: true, paidUntil: true } },
      lead: { select: { ...personSelect, status: true } },
      assignee: { select: staffSelect },
      members: { select: { user: { select: personSelect } } },
      files: { where: { commentId: null }, orderBy: { createdAt: "asc" } },
      comments: { orderBy: { createdAt: "asc" }, include: { files: { orderBy: { createdAt: "asc" } } } },
    },
  });
  if (!t) return NextResponse.json({ error: "Задача не найдена" }, { status: 404 });
  return NextResponse.json({ ...t, assignee: staffRef(t.assignee), members: t.members.map(m => m.user), canManage: scope.all, me: session.id });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("tasks");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const before = await prisma.task.findUnique({ where: { id }, select: { assigneeId: true, description: true, title: true } });
  if (!before) return NextResponse.json({ error: "Задача не найдена" }, { status: 404 });
  const scope = await taskScope(session);
  if (!(await canTouch(scope, id))) return NextResponse.json({ error: "Это не ваша задача" }, { status: 403 });
  const b = await req.json().catch(() => ({}));

  // Перетаскивание на доске: колонка и новый порядок карточек в ней
  if (typeof b.columnId === "string") {
    try { await moveTask(id, b.columnId, Array.isArray(b.orderedIds) ? b.orderedIds.map(String) : [], await adminNameOf(session)); }
    catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }
    return NextResponse.json({ ok: true });
  }

  const data: Record<string, unknown> = {};
  if (typeof b.done === "boolean") {
    data.doneAt = b.done ? new Date() : null;
    // Кто закрыл — для статистики «кто когда выполнял»
    data.doneBy = b.done ? await adminNameOf(session) : "";
    // Колонку раскладка пересчитает сама: «готово» или первая рабочая
    data.columnId = null;
  }
  if (typeof b.title === "string" && b.title.trim()) data.title = b.title.trim().slice(0, 300);
  if (typeof b.message === "string") data.message = b.message.trim();
  if (typeof b.description === "string") data.description = b.description.trim().slice(0, 20000);
  if (b.dueAt !== undefined) data.dueAt = parseDue(b.dueAt);
  if (b.priority !== undefined) {
    const p = parsePriority(b.priority);
    if (!p) return NextResponse.json({ error: "Неизвестная срочность" }, { status: 400 });
    data.priority = p;
  }
  // Привязка к резиденту или заявке — карточка открывается из задачи
  if (b.userId !== undefined) data.userId = b.userId ? String(b.userId) : null;
  if (b.leadId !== undefined) data.leadId = b.leadId ? String(b.leadId) : null;
  // Перенос на другую доску — в её первую колонку
  if (typeof b.boardId === "string") { data.boardId = b.boardId; data.columnId = null; data.doneAt = null; }
  // Передавать задачи другим может только супер-админ
  if (b.assigneeId !== undefined && scope.all) data.assigneeId = b.assigneeId ? String(b.assigneeId) : null;

  const task = await prisma.task.update({ where: { id }, data });

  if (Array.isArray(b.memberIds)) {
    const ids = b.memberIds.map(String);
    await prisma.taskMember.deleteMany({ where: { taskId: id, userId: { notIn: ids } } });
    await addMembers(id, ids);
  }
  // Передали другому сотруднику — он узнаёт об этом в Telegram, как и о заявке
  if (task.assigneeId && task.assigneeId !== before.assigneeId && !task.doneAt) await notifyTaskAssignee(task.id, session);
  // Упомянули в описании — пишем только тем, кого упомянули впервые
  if (typeof b.description === "string") {
    const was = new Set((await mentionedStaff(before.description)).map(s => s.id));
    const fresh = (await mentionedStaff(task.description)).filter(s => !was.has(s.id));
    await addMembers(id, fresh.map(s => s.id));
    await notifyMentioned(fresh, task, task.description, await adminNameOf(session));
  }
  return NextResponse.json(task);
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("tasks");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const scope = await taskScope(session);
  if (!scope.all) return NextResponse.json({ error: "Удаление задач доступно только супер-администратору" }, { status: 403 });
  const { id } = await params;
  await unlinkTaskFiles({ taskId: id });
  await prisma.task.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
