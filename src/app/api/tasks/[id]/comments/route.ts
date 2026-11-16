import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { adminNameOf } from "@/lib/admin-name";
import { taskScope } from "@/lib/tasks";
import { addMembers, canTouch, mentionedStaff, notifyMentioned } from "@/lib/task-board";
import { saveTaskFiles, TaskFileError } from "@/lib/task-files";

/**
 * Комментарий: текст с отсылками @ и файлы (multipart: body, files).
 * Упомянутые сотрудники становятся участниками и получают сообщение в Telegram
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("tasks");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const scope = await taskScope(session);
  if (!(await canTouch(scope, id))) return NextResponse.json({ error: "Задача недоступна" }, { status: 403 });
  const task = await prisma.task.findUnique({ where: { id }, select: { id: true, title: true, assigneeId: true } });
  if (!task) return NextResponse.json({ error: "Задача не найдена" }, { status: 404 });

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Некорректный запрос" }, { status: 400 });
  const body = String(form.get("body") ?? "").trim().slice(0, 20000);
  const files = form.getAll("files").filter((f): f is File => typeof f !== "string");
  if (!body && !files.length) return NextResponse.json({ error: "Пустой комментарий" }, { status: 400 });

  const author = await adminNameOf(session);
  const comment = await prisma.taskComment.create({ data: { taskId: id, authorName: author, authorId: session.id, body } });
  try {
    await saveTaskFiles(id, files, comment.id);
  } catch (e) {
    await prisma.taskComment.delete({ where: { id: comment.id } });
    return NextResponse.json({ error: e instanceof TaskFileError ? e.message : "Не удалось сохранить файл" }, { status: 400 });
  }
  const mentioned = await mentionedStaff(body);
  await addMembers(id, mentioned.map(s => s.id));
  await notifyMentioned(mentioned, task, body, author);
  return NextResponse.json(await prisma.taskComment.findUnique({ where: { id: comment.id }, include: { files: true } }), { status: 201 });
}
