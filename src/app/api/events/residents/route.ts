import { NextResponse } from "next/server";
import { denyUnlessSection } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const denied = await denyUnlessSection("events");
  if (denied) return denied;
  return NextResponse.json(await prisma.user.findMany({
    where: { isDuplicate: false },
    select: { id: true, firstName: true, lastName: true, username: true, phone: true, telegramId: true, status: true, bizField: true },
    orderBy: { firstName: "asc" },
  }));
}
