import { denyUnlessAnySection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { writeFile, unlink } from "fs/promises";
import { randomUUID } from "crypto";
import {
  ALLOWED_IMAGE_TYPES, MAX_IMAGE_BYTES, uploadsDir, uploadPath, uploadUrl, isUploadedImage,
} from "@/lib/uploads";
import path from "path";

/** Загрузка обложки мероприятия */
export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessAnySection("events", "tournaments");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const form = await req.formData();
  const file = form.get("file") as File | null;
  if (!file) return NextResponse.json({ error: "Файл не выбран" }, { status: 400 });

  const ext = ALLOWED_IMAGE_TYPES[file.type];
  if (!ext) {
    return NextResponse.json(
      { error: "Подойдёт картинка JPG, PNG, WEBP или GIF" },
      { status: 400 }
    );
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return NextResponse.json(
      { error: `Файл больше ${Math.round(MAX_IMAGE_BYTES / 1024 / 1024)} МБ — выберите поменьше` },
      { status: 400 }
    );
  }

  const name = `${randomUUID()}.${ext}`;
  await writeFile(path.join(uploadsDir(), name), Buffer.from(await file.arrayBuffer()));

  return NextResponse.json({ url: uploadUrl(name) }, { status: 201 });
}

/** Удаление ранее загруженной картинки — вызывается, когда админ её убирает */
export async function DELETE(req: NextRequest) {
  const sectionDenied = await denyUnlessAnySection("events", "tournaments");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { url } = await req.json().catch(() => ({ url: "" }));
  if (!isUploadedImage(url)) return NextResponse.json({ ok: true }); // внешняя ссылка — удалять нечего

  const file = uploadPath(String(url).replace("/api/payment-image/", ""));
  if (file) await unlink(file).catch(() => {});
  return NextResponse.json({ ok: true });
}
