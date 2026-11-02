import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

/**
 * Лиды — люди, пришедшие в бота продаж.
 *
 * Держатся отдельно от резидентов намеренно: пока оплата не подтверждена,
 * человек не должен попадать ни в список резидентов, ни в рассылки клуба,
 * ни в счётчики дашборда.
 */
export async function GET(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("pipeline");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const status = req.nextUrl.searchParams.get("status") ?? "";
  const search = (req.nextUrl.searchParams.get("search") ?? "").trim();

  const leads = await prisma.lead.findMany({
    where: {
      ...(status ? { status } : {}),
      ...(search
        ? {
            OR: [
              { firstName: { contains: search } },
              { lastName: { contains: search } },
              { username: { contains: search } },
              { phone: { contains: search } },
            ],
          }
        : {}),
    },
    include: { tariff: true },
    orderBy: { updatedAt: "desc" },
  });

  // Счётчики по стадиям — для доски в панели
  const grouped = await prisma.lead.groupBy({ by: ["status"], _count: true });
  const counts = Object.fromEntries(grouped.map(g => [g.status, g._count]));

  // Название блока, на котором человек остановился. Берём из воронки, а не из
  // словаря в коде: блоки теперь заводит менеджер, и их ключей код не знает
  const screens = await prisma.presaleScreen.findMany({ select: { key: true, title: true } });
  const titles = new Map(screens.map(s => [s.key, s.title]));

  return NextResponse.json({
    leads: leads.map(l => ({ ...l, stepLabel: l.step ? titles.get(l.step) ?? "" : "" })),
    counts,
  });
}
