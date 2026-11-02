import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { taskScope } from "@/lib/tasks";
import { canTouch } from "@/lib/task-board";
import { saveTaskFiles, TaskFileError } from "@/lib/task-files";

/** Файлы к самой задаче — макеты, таблицы, скриншоты (multipart: files) */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("tasks");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  if (!(await canTouch(await taskScope(session), id))) return NextResponse.json({ error: "Задача недоступна" }, { status: 403 });
  const form = await req.formData().catch(() => null);
  const files = form?.getAll("files").filter((f): f is File => typeof f !== "string") ?? [];
  if (!files.length) return NextResponse.json({ error: "Выберите файл" }, { status: 400 });
  try {
    return NextResponse.json(await saveTaskFiles(id, files), { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof TaskFileError ? e.message : "Не удалось сохранить файл" }, { status: 400 });
  }
}
