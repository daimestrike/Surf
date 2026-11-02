import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { readFile, stat } from "fs/promises";
import { prisma } from "@/lib/prisma";
import { uploadPath } from "@/lib/uploads";
import { taskScope } from "@/lib/tasks";
import { canTouch } from "@/lib/task-board";

/**
 * Отдаёт вложение задачи — только сотрудникам панели. Картинки и PDF
 * открываются в браузере, остальное скачивается под исходным именем
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ file: string }> }) {
  const sectionDenied = await denyUnlessSection("tasks");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { file } = await params;
  const full = uploadPath(file, "tasks");
  if (!full) return NextResponse.json({ error: "Некорректное имя файла" }, { status: 400 });
  const meta = await prisma.taskFile.findFirst({ where: { file }, select: { name: true, mime: true, taskId: true } });
  if (!meta) return NextResponse.json({ error: "Файл не найден" }, { status: 404 });
  // Ассистент видит вложения только своих задач — как и сами задачи
  if (!(await canTouch(await taskScope(session), meta.taskId))) return NextResponse.json({ error: "Файл недоступен" }, { status: 403 });
  try { await stat(full); } catch { return NextResponse.json({ error: "Файл не найден" }, { status: 404 }); }
  const inline = meta.mime.startsWith("image/") || meta.mime === "application/pdf" || meta.mime.startsWith("video/") || meta.mime.startsWith("audio/");
  return new NextResponse(new Uint8Array(await readFile(full)), {
    headers: {
      "Content-Type": meta.mime,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
    },
  });
}
