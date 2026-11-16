import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { readFile, stat } from "fs/promises";
import path from "path";
import { uploadPath } from "@/lib/uploads";

const MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/** Отдаёт договор или счёт из хранилища — только сотрудникам панели */
export async function GET(_: NextRequest, { params }: { params: Promise<{ file: string }> }) {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { file } = await params;
  const full = uploadPath(file, "documents");
  if (!full) return NextResponse.json({ error: "Некорректное имя файла" }, { status: 400 });
  try { await stat(full); } catch { return NextResponse.json({ error: "Файл не найден" }, { status: 404 }); }
  const data = await readFile(full);
  // ?name= — исходное имя файла из архива: в браузере сохраняется «Договор Иванов.pdf», а не uuid
  const name = String(_.nextUrl.searchParams.get("name") ?? "").replace(/[\r\n"]/g, "").slice(0, 200);
  return new NextResponse(new Uint8Array(data), {
    headers: {
      "Content-Type": MIME[path.extname(full).toLowerCase()] ?? "application/octet-stream",
      "Cache-Control": "private, max-age=3600",
      ...(name ? { "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(name)}` } : {}),
    },
  });
}
