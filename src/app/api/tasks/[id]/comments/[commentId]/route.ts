import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { unlinkTaskFiles } from "@/lib/task-files";

/** Удалить комментарий может его автор или супер-админ */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string; commentId: string }> }) {
  const sectionDenied = await denyUnlessSection("tasks");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, commentId } = await params;
  const c = await prisma.taskComment.findFirst({ where: { id: commentId, taskId: id } });
  if (!c) return NextResponse.json({ error: "Комментарий не найден" }, { status: 404 });
  if (c.authorId !== session.id && session.role !== "super_admin") {
    return NextResponse.json({ error: "Удалить можно только свой комментарий" }, { status: 403 });
  }
  await unlinkTaskFiles({ commentId });
  await prisma.taskComment.delete({ where: { id: commentId } });
  return NextResponse.json({ ok: true });
}
