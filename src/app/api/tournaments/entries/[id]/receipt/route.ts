import { NextRequest, NextResponse } from "next/server";
import { readFileSync, existsSync } from "fs";
import { denyUnlessSection } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { uploadPath } from "@/lib/uploads";
import { contentTypeByName } from "@/lib/tg-download";

/** Чек участника турнира — файл, который бот сохранил при получении */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await denyUnlessSection("tournaments");
  if (denied) return denied;
  const { id } = await params;
  const entry = await prisma.tournamentEntry.findUnique({ where: { id }, select: { receiptFile: true } });
  const file = entry?.receiptFile ? uploadPath(entry.receiptFile, "proofs") : null;
  if (!file || !existsSync(file)) return NextResponse.json({ error: "Чек не сохранён — он есть в уведомлении в Telegram" }, { status: 404 });
  const headers = new Headers({ "Content-Type": contentTypeByName(entry!.receiptFile!), "Cache-Control": "private, max-age=3600" });
  if (req.nextUrl.searchParams.get("download") === "1") headers.set("Content-Disposition", `attachment; filename="receipt_${id}.${entry!.receiptFile!.split(".").pop()}"`);
  return new NextResponse(new Uint8Array(readFileSync(file)), { headers });
}
