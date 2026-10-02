import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { writeFile, unlink } from "fs/promises";
import { prisma } from "@/lib/prisma";
import { getSession, denyUnlessSuperAdmin } from "@/lib/auth";
import { uploadPath } from "@/lib/uploads";
import { probeVideo, ownedVideo } from "@/lib/video-notes";
import { MAX_VIDEO_BYTES, VIDEO_ACTIONS } from "@/lib/video-note-types";
import { parseModules } from "@/bot/types";

type Params = { params: Promise<{ id: string }> };
export async function GET(_: NextRequest, { params }: Params) {
  if (!await getSession()) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id: botId } = await params;
  const [videos, actions] = await Promise.all([
    prisma.videoNote.findMany({ where: { botId }, orderBy: { createdAt: "desc" }, select: { id: true, name: true, duration: true, length: true } }),
    prisma.botVideoAction.findMany({ where: { botId } }),
  ]);
  return NextResponse.json({ videos, actions });
}
export async function POST(req: NextRequest, { params }: Params) {
  if (!await getSession()) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id: botId } = await params;
  if (!await prisma.bot.findUnique({ where: { id: botId } })) return NextResponse.json({ error: "Бот не найден" }, { status: 404 });
  if (Number(req.headers.get("content-length")) > MAX_VIDEO_BYTES + 65536) return NextResponse.json({ error: "Максимум 20 МБ" }, { status: 413 });
  // Ограничиваем также поток без Content-Length, прежде чем разбирать multipart.
  if (!req.body) return NextResponse.json({ error: "Файл не выбран" }, { status: 400 });
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_VIDEO_BYTES + 65536) {
      await reader.cancel();
      return NextResponse.json({ error: "Максимум 20 МБ" }, { status: 413 });
    }
    chunks.push(value);
  }
  let form: FormData;
  try {
    form = await new Response(new Uint8Array(Buffer.concat(chunks)), { headers: { "Content-Type": req.headers.get("content-type") || "" } }).formData();
  } catch { return NextResponse.json({ error: "Некорректная загрузка файла" }, { status: 400 }); }
  const file = form.get("file");
  if (!(file instanceof File) || !file.size || file.size > MAX_VIDEO_BYTES) return NextResponse.json({ error: "Выберите MP4 размером до 20 МБ" }, { status: 400 });
  const name = `${randomUUID()}.mp4`;
  const dest = uploadPath(name, "video-notes")!;
  try {
    await writeFile(dest, Buffer.from(await file.arrayBuffer()));
    const meta = await probeVideo(dest);
    const video = await prisma.videoNote.create({ data: { botId, name: file.name.slice(0, 150), file: name, ...meta } });
    return NextResponse.json({ id: video.id, name: video.name, ...meta }, { status: 201 });
  } catch (e) {
    await unlink(dest).catch(() => {});
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
export async function PATCH(req: NextRequest, { params }: Params) {
  const denied = await denyUnlessSuperAdmin("Настройка видеокружков бота");
  if (denied) return denied;
  const { id: botId } = await params;
  const bot = await prisma.bot.findUnique({ where: { id: botId } });
  if (!bot) return NextResponse.json({ error: "Бот не найден" }, { status: 404 });
  const body = await req.json();
  const action = VIDEO_ACTIONS.find(a => a.key === body.action);
  if (!action || (action.module !== "all" && !parseModules(bot.modules).includes(action.module))) return NextResponse.json({ error: "Действие недоступно этому боту" }, { status: 400 });
  if (body.videoNoteId) {
    if (typeof body.videoNoteId !== "string" || !await ownedVideo(botId, body.videoNoteId)) return NextResponse.json({ error: "Выберите кружок этого бота" }, { status: 400 });
    await prisma.botVideoAction.upsert({ where: { botId_action: { botId, action: action.key } }, create: { botId, action: action.key, videoNoteId: body.videoNoteId }, update: { videoNoteId: body.videoNoteId, lastError: "" } });
  } else {
    await prisma.botVideoAction.deleteMany({ where: { botId, action: action.key } });
  }
  return NextResponse.json({ ok: true });
}
