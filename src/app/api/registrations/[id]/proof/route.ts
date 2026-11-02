import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { readFileSync, existsSync } from "fs";
import { prisma } from "@/lib/prisma";
import { getBotToken } from "@/lib/bot-token";
import { uploadPath } from "@/lib/uploads";
import { contentTypeByName } from "@/lib/tg-download";

/**
 * Чек оплаты. Сначала ищем файл у себя на диске — так он не зависит ни от срока
 * жизни ссылки Telegram (около часа), ни от смены токена бота. Если файла нет
 * (чеки, полученные до этой доработки), ходим в Telegram и отдаём байты сами:
 * прямую ссылку наружу не отдаём, чтобы токен бота не утекал в браузер.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("events");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const download = req.nextUrl.searchParams.get("download") === "1";

  const reg = await prisma.eventRegistration.findUnique({ where: { id } });
  if (!reg) return NextResponse.json({ error: "Заявка не найдена" }, { status: 404 });

  // ── Свой файл ──────────────────────────────────────────────────────────────
  if (reg.proofFile) {
    const file = uploadPath(reg.proofFile, "proofs");
    if (file && existsSync(file)) {
      return fileResponse(
        readFileSync(file),
        contentTypeByName(reg.proofFile),
        id,
        reg.proofFile.split(".").pop(),
        download
      );
    }
  }

  // ── Запасной путь: файл ещё только в Telegram ──────────────────────────────
  if (!reg.proofFileId) return NextResponse.json({ error: "Чек не прикреплён" }, { status: 404 });

  const token = await getBotToken();
  if (!token) return NextResponse.json({ error: "Токен бота не задан" }, { status: 500 });

  const metaRes = await fetch(
    `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(reg.proofFileId)}`
  );
  const meta = await metaRes.json();
  if (!meta.ok) {
    // Самая частая причина — чек получен другим ботом: file_id привязан к боту
    return NextResponse.json(
      { error: "Telegram не отдаёт файл: чек получен до смены токена бота." },
      { status: 404 }
    );
  }

  const filePath: string = meta.result.file_path;
  const fileRes = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`);
  if (!fileRes.ok) return NextResponse.json({ error: "Не удалось скачать файл" }, { status: 502 });

  const buf = Buffer.from(await fileRes.arrayBuffer());
  const contentType = fileRes.headers.get("Content-Type") || contentTypeByName(filePath);
  return fileResponse(buf, contentType, id, filePath.split(".").pop(), download);
}

function fileResponse(
  body: Buffer,
  contentType: string,
  regId: string,
  ext: string | undefined,
  download: boolean
) {
  const headers = new Headers();
  headers.set("Content-Type", contentType);
  // Чек не меняется — пусть браузер не перекачивает его при каждом открытии списка
  headers.set("Cache-Control", "private, max-age=3600");
  if (download) {
    headers.set("Content-Disposition", `attachment; filename="proof_${regId}.${ext || "jpg"}"`);
  }
  return new NextResponse(new Uint8Array(body), { headers });
}
