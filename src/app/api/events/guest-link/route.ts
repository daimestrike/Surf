import { NextResponse } from "next/server";
import { denyUnlessSection } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

/** @username клубного бота — для ссылки на открытое мероприятие t.me/бот?start=ev_<id> */
export async function GET() {
  const denied = await denyUnlessSection("events");
  if (denied) return denied;
  const club = await prisma.bot.findFirst({ where: { isPrimary: true }, select: { username: true } });
  return NextResponse.json({ username: (club?.username ?? "").replace(/^@/, "") });
}
