import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { adminNameOf } from "@/lib/admin-name";
import { staffSelect, staffRef } from "@/lib/staff";
import { notifyTaskAssignee, taskScope } from "@/lib/tasks";
import { addMembers, columnOf, mineWhere, parseDue, parsePriority, listBoards, mentionedStaff, notifyMentioned, onBoard, visibleWhere } from "@/lib/task-board";

const personSelect = { id: true, firstName: true, lastName: true } as const;

/**
 * Задачи.
 *
 * ?board=<id> — карточки доски с колонкой, где каждую показать: так работает
 * раздел «Задачи». Без него — прежний список по резиденту, заявке или
 * сотруднику: им пользуются карточка резидента и воронка.
 */
export async function GET(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("tasks");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const q = req.nextUrl.searchParams;
  const scope = await taskScope(session);
  // ?scope=1 — странице нужно знать, кто смотрит, до загрузки списка
  if (q.get("scope") === "1") return NextResponse.json(scope);
  if (!scope.all && !scope.staff) return NextResponse.json([]);

  const boardId = q.get("board");
  if (boardId) {
    const boards = await listBoards();
    const board = boards.find(b => b.id === boardId);
    if (!board) return NextResponse.json({ error: "Доска не найдена" }, { status: 404 });
    const tasks = await prisma.task.findMany({
      // Напоминания, которые бот шлёт резиденту, сотруднику делать не надо
      where: {
        forWhom: "manager",
        AND: [
          board.id === boards[0].id ? { OR: [{ boardId: board.id }, { boardId: null }] } : { boardId: board.id },
          visibleWhere(scope),
          // ?mine=1 — «Мои задачи»; «Все» доступны супер-админу
          q.get("mine") === "1" || !scope.all ? mineWhere(session, scope) : {},
        ],
      },
      orderBy: [{ position: "asc" }, { createdAt: "desc" }],
      include: {
        user: { select: personSelect }, lead: { select: personSelect },
        assignee: { select: staffSelect },
        members: { select: { user: { select: personSelect } } },
        _count: { select: { comments: true, files: true } },
      },
      take: 1000,
    });
    return NextResponse.json(tasks
      .filter(t => onBoard(t, board.id, boards[0].id))
      .map(t => ({ ...t, assignee: staffRef(t.assignee), column: columnOf(t, board.columns), members: t.members.map(m => m.user) })));
  }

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
  const sectionDenied = await denyUnlessSection("tasks");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  const title = String(b.title ?? "").trim();
  if (!title) return NextResponse.json({ error: "Укажите задачу" }, { status: 400 });
  const scope = await taskScope(session);
  if (!scope.all && !scope.staff) return NextResponse.json({ error: "Ваш аккаунт не привязан к сотруднику — попросите супер-админа" }, { status: 403 });
  // Ассистент ставит задачи только себе
  const assigneeId = scope.all ? (b.assigneeId ? String(b.assigneeId) : null) : scope.staff!.id;

  // Колонка задаёт и доску, и «выполнено»: карточку можно завести сразу в «Готово»
  const column = b.columnId ? await prisma.taskColumn.findUnique({ where: { id: String(b.columnId) } }) : null;
  if (b.columnId && !column) return NextResponse.json({ error: "Колонка не найдена" }, { status: 400 });
  const description = typeof b.description === "string" ? b.description.trim().slice(0, 20000) : "";
  const by = await adminNameOf(session);

  const task = await prisma.task.create({
    data: {
      title: title.slice(0, 300),
      message: typeof b.message === "string" ? b.message.trim() : "",
      description,
      // Задача может быть и без человека: «заказать мерч», «обновить презентацию»
      userId: b.userId ? String(b.userId) : null,
      leadId: b.leadId ? String(b.leadId) : null,
      // Без явного ответственного задача остаётся общей: аккаунт панели — не сотрудник
      assigneeId,
      kind: "custom",
      forWhom: "manager",
      dueAt: parseDue(b.dueAt),
      boardId: column?.boardId ?? (b.boardId ? String(b.boardId) : null),
      columnId: column?.id ?? null,
      // Новая карточка — наверх колонки
      position: -Date.now() / 1000,
      doneAt: column?.isDone ? new Date() : null,
      createdBy: by,
      createdById: session.id,
      priority: parsePriority(b.priority) ?? "normal",
    },
  });

  const members = Array.isArray(b.memberIds) ? b.memberIds.map(String) : [];
  const mentioned = await mentionedStaff(description);
  await addMembers(task.id, [...members, ...mentioned.map(s => s.id)]);
  if (task.assigneeId && scope.all) await notifyTaskAssignee(task.id, session);
  await notifyMentioned(mentioned.filter(s => s.id !== task.assigneeId), task, description, by);
  return NextResponse.json(task, { status: 201 });
}
