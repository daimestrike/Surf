import { execFile } from "child_process";
import { promisify } from "util";
import type { Telegram, Context } from "telegraf";
import { prisma } from "./prisma";
import { uploadPath } from "./uploads";
import type { VideoAction } from "./video-note-types";

const run = promisify(execFile);
/** Проверяем содержимое на сервере, а не расширение или данные браузера. */
export async function probeVideo(file: string) {
  let stdout: string;
  try {
    ({ stdout } = await run("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file], { timeout: 15_000, maxBuffer: 1024 * 1024 }));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error("На сервере требуется ffprobe (пакет FFmpeg). Обратитесь к администратору.");
    throw new Error("Не удалось прочитать видео. Загрузите исправный MP4.");
  }
  const data = JSON.parse(stdout);
  const videos = data.streams?.filter((s: { codec_type: string }) => s.codec_type === "video") ?? [];
  const v = videos[0];
  const duration = Number(data.format?.duration);
  if (videos.length !== 1 || !v || v.codec_name !== "h264" || !String(data.format?.format_name).includes("mp4")) throw new Error("Нужен MP4 с видео H.264.");
  if (!Number.isFinite(duration) || duration <= 0 || duration > 60) throw new Error("Длительность кружка — от 1 до 60 секунд.");
  if (!v.width || v.width !== v.height || v.width > 1080) throw new Error("Нужно квадратное видео размером до 1080 × 1080. Подготовьте квадратный кадр перед загрузкой.");
  if (data.streams.some((s: { codec_type: string; codec_name: string }) => s.codec_type === "audio" && s.codec_name !== "aac")) throw new Error("Звуковая дорожка MP4 должна быть в формате AAC.");
  return { duration: Math.ceil(duration), length: v.width as number };
}

export async function ownedVideo(botId: string, id: string) {
  return prisma.videoNote.findFirst({ where: { id, botId } });
}

export async function sendVideoNote(telegram: Telegram, botId: string, chatId: string | number, id: string) {
  const video = await ownedVideo(botId, id);
  const file = video && uploadPath(video.file, "video-notes");
  if (!video || !file) throw new Error("Кружок не найден у выбранного бота");
  return telegram.sendVideoNote(chatId, { source: file }, { duration: video.duration, length: video.length });
}

/** Ошибка видео не должна прервать регистрацию, оплату или главное меню. */
export async function sendActionVideo(ctx: Context, botId: string, action: VideoAction) {
  if (ctx.chat?.type !== "private") return;
  try {
    const rule = await prisma.botVideoAction.findUnique({ where: { botId_action: { botId, action } } });
    if (!rule) return;
    try {
      await sendVideoNote(ctx.telegram, botId, ctx.chat.id, rule.videoNoteId);
      if (rule.lastError) await prisma.botVideoAction.updateMany({ where: { id: rule.id }, data: { lastError: "" } });
    } catch {
      await prisma.botVideoAction.updateMany({ where: { id: rule.id }, data: { lastError: "Кружок не доставлен. Проверьте файл и доступность Telegram; текст сценария отправляется отдельно." } });
    }
  } catch {
    console.error(`[video-note] Не удалось выполнить действие ${action} бота ${botId}`);
  }
}
