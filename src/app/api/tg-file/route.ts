import { NextRequest, NextResponse } from "next/server";
import { readFileSync, existsSync } from "fs";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { getBotToken } from "@/lib/bot-token";
import { uploadPath } from "@/lib/uploads";
import { contentTypeByName } from "@/lib/tg-download";

/**
 * Файл из диалога. Сначала ищем скачанную копию у себя: file_id привязан к боту
 * и перестаёт работать после смены токена, а ссылка от getFile живёт около часа.
 * В Telegram ходим только за старыми файлами, у которых копии ещё нет.
 */
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const fileId = req.nextUrl.searchParams.get("fileId");
  const download = req.nextUrl.searchParams.get("download");
  if (!fileId) return NextResponse.json({ error: "fileId required" }, { status: 400 });

  const msg = await prisma.dialogMessage.findFirst({
    where: { fileId },
    select: { file: true },
  });

  if (msg?.file) {
    const path = uploadPath(msg.file, "dialogs");
    if (path && existsSync(path)) {
      return fileResponse(readFileSync(path), contentTypeByName(msg.file), msg.file, !!download);
    }
  }

  const token = await getBotToken();
  if (!token) return NextResponse.json({ error: "Токен бота не задан" }, { status: 500 });

  const metaRes = await fetch(
    `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`
  );
  const meta = await metaRes.json();
  if (!meta.ok) {
    return NextResponse.json(
      { error: "Telegram не отдаёт файл: он получен до смены токена бота." },
      { status: 404 }
    );
  }

  const filePath: string = meta.result.file_path;
  const resp = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`);
  if (!resp.ok) return NextResponse.json({ error: "Не удалось скачать файл" }, { status: 502 });

  const buf = Buffer.from(await resp.arrayBuffer());
  const contentType = resp.headers.get("content-type") || contentTypeByName(filePath);
  return fileResponse(buf, contentType, filePath.split("/").pop() || "file", !!download);
}

function fileResponse(body: Buffer, contentType: string, fileName: string, download: boolean) {
  const headers = new Headers();
  headers.set("Content-Type", contentType);
  headers.set("Cache-Control", "private, max-age=3600");
  if (download) headers.set("Content-Disposition", `attachment; filename="${fileName}"`);
  return new NextResponse(new Uint8Array(body), { headers });
}
