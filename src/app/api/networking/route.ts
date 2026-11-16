import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const sectionDenied = await denyUnlessSection("coffee");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const profiles = await prisma.networkingProfile.findMany({
    where: { wantsMatch: true },
    include: { user: true },
  });

  return NextResponse.json(profiles);
}

// Запуск мэтчинга (только super_admin)
export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("coffee");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session || session.role !== "super_admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const profiles = await prisma.networkingProfile.findMany({
    where: { wantsMatch: true, matchedWith: null },
    include: { user: true },
  });

  const pairs: { a: typeof profiles[0]; b: typeof profiles[0] }[] = [];
  const shuffled = [...profiles].sort(() => Math.random() - 0.5);

  for (let i = 0; i + 1 < shuffled.length; i += 2) {
    pairs.push({ a: shuffled[i], b: shuffled[i + 1] });
  }

  for (const pair of pairs) {
    await prisma.networkingProfile.update({
      where: { id: pair.a.id },
      data: { matchedWith: pair.b.userId },
    });
    await prisma.networkingProfile.update({
      where: { id: pair.b.id },
      data: { matchedWith: pair.a.userId },
    });

    // TODO: уведомить через бот
    console.log(`Matched: ${pair.a.user.firstName} <-> ${pair.b.user.firstName}`);
  }

  return NextResponse.json({ matched: pairs.length, unmatched: shuffled.length % 2 });
}
