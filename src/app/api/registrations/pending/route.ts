import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { toProofInfo } from "@/lib/proof-info";

export async function GET() {
  const sectionDenied = await denyUnlessSection("events");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const regs = await prisma.eventRegistration.findMany({
    where: { status: "pending" },
    include: {
      user: { select: { firstName: true, lastName: true, username: true, telegramId: true } },
      event: { select: { id: true, title: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  // Раньше здесь на каждую заявку ходили в Telegram за ссылкой на файл. Ссылка
  // живёт около часа, а страница грузится один раз — открытая вкладка показывала
  // битые картинки. Теперь отдаём только признаки, а сам файл идёт через
  // /api/registrations/{id}/proof.
  return NextResponse.json(regs.map(toProofInfo));
}
