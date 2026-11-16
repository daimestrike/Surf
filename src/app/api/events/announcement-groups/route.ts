import { NextResponse } from "next/server";
import { denyUnlessSection } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

/** Только адресаты анонса — без участников и настроек закрытого раздела чатов. */
export async function GET() {
  const denied = await denyUnlessSection("events");
  if (denied) return denied;
  return NextResponse.json(await prisma.telegramGroup.findMany({
    where: { isActive: true },
    select: { chatId: true, title: true },
    orderBy: { addedAt: "desc" },
  }));
}
