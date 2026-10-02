import { NextRequest, NextResponse } from "next/server";
import { readFile } from "fs/promises";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { uploadPath } from "@/lib/uploads";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!await getSession()) return new NextResponse(null, { status: 401 });
  const { id } = await params;
  const video = await prisma.videoNote.findUnique({ where: { id } });
  const file = video && uploadPath(video.file, "video-notes");
  if (!file) return new NextResponse(null, { status: 404 });
  let data: Buffer;
  try { data = await readFile(file); } catch { return new NextResponse(null, { status: 404 }); }
  const headers = { "Content-Type": "video/mp4", "Cache-Control": "private, no-store", "Accept-Ranges": "bytes", "X-Content-Type-Options": "nosniff" };
  const range = req.headers.get("range");
  if (range) {
    const m = /^bytes=(\d+)-(\d*)$/.exec(range);
    const start = m ? Number(m[1]) : NaN;
    const end = m?.[2] ? Math.min(Number(m[2]), data.length - 1) : data.length - 1;
    if (!Number.isSafeInteger(start) || start < 0 || start > end) return new NextResponse(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${data.length}` } });
    return new NextResponse(new Uint8Array(data.subarray(start, end + 1)), { status: 206, headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${data.length}`, "Content-Length": String(end - start + 1) } });
  }
  return new NextResponse(new Uint8Array(data), { headers: { ...headers, "Content-Length": String(data.length) } });
}
