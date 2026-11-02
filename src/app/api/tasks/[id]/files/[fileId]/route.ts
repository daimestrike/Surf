import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { taskScope } from "@/lib/tasks";
import { canTouch } from "@/lib/task-board";
import { removeTaskFile } from "@/lib/task-files";

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  const sectionDenied = await denyUnlessSection("tasks");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, fileId } = await params;
  if (!(await canTouch(await taskScope(session), id))) return NextResponse.json({ error: "Задача недоступна" }, { status: 403 });
  const f = await prisma.taskFile.findFirst({ where: { id: fileId, taskId: id } });
  if (!f) return NextResponse.json({ error: "Файл не найден" }, { status: 404 });
  await removeTaskFile(fileId);
  return NextResponse.json({ ok: true });
}
