import { writeFile, unlink } from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { prisma } from "./prisma";
import { ALLOWED_TASK_FILE_TYPES, MAX_TASK_FILE_BYTES, uploadsDir, uploadPath } from "./uploads";

/** Вложения задач: файл в uploads/tasks, запись — в TaskFile */

export class TaskFileError extends Error {}

export async function saveTaskFiles(taskId: string, files: File[], commentId: string | null = null) {
  const saved = [];
  for (const f of files) {
    if (!f || typeof f === "string" || !f.size) continue;
    const ext = ALLOWED_TASK_FILE_TYPES[f.type];
    if (!ext) throw new TaskFileError(`«${f.name}»: такой тип файла не принимаем. Подойдут картинки, PDF, Word, Excel, PowerPoint, TXT, CSV, ZIP, MP4, MP3`);
    if (f.size > MAX_TASK_FILE_BYTES) throw new TaskFileError(`«${f.name}» больше 25 МБ`);
    const file = `task-${randomUUID()}.${ext}`;
    await writeFile(path.join(uploadsDir("tasks"), file), Buffer.from(await f.arrayBuffer()));
    saved.push(await prisma.taskFile.create({
      data: { taskId, commentId, file, name: String(f.name || file).slice(0, 200), mime: f.type, size: f.size },
    }));
  }
  return saved;
}

export async function removeTaskFile(id: string) {
  const f = await prisma.taskFile.delete({ where: { id } });
  const p = uploadPath(f.file, "tasks");
  if (p) await unlink(p).catch(() => {});
}

/** Файлы с диска — при удалении задачи или комментария, записи уйдут каскадом */
export async function unlinkTaskFiles(where: { taskId?: string; commentId?: string }) {
  const files = await prisma.taskFile.findMany({ where, select: { file: true } });
  for (const f of files) {
    const p = uploadPath(f.file, "tasks");
    if (p) await unlink(p).catch(() => {});
  }
}
