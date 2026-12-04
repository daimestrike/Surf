import { denyUnlessAnySection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { readFile, stat } from "fs/promises";
import path from "path";
import { uploadPath } from "@/lib/uploads";

const MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

/** Отдаёт загруженную обложку мероприятия */
export async function GET(_: NextRequest, { params }: { params: Promise<{ file: string }> }) {
  const sectionDenied = await denyUnlessAnySection("events", "tournaments");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { file } = await params;
  const full = uploadPath(file);
  if (!full) return NextResponse.json({ error: "Некорректное имя файла" }, { status: 400 });

  try {
    await stat(full);
  } catch {
    return NextResponse.json({ error: "Картинка не найдена" }, { status: 404 });
  }

  const data = await readFile(full);
  return new NextResponse(new Uint8Array(data), {
    headers: {
      "Content-Type": MIME[path.extname(full).toLowerCase()] ?? "application/octet-stream",
      "Cache-Control": "private, max-age=86400",
    },
  });
}
