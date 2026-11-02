import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { proposeMatches, proposeManual, candidates } from "@/lib/coffee";

/** Участники нетворкинга и предложенные пары */
export async function GET() {
  const sectionDenied = await denyUnlessSection("coffee");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const [matches, participants, free, residents] = await Promise.all([
    prisma.coffeeMatch.findMany({
      where: { status: { in: ["proposed", "introduced", "done"] } },
      include: { a: true, b: true },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.networkingProfile.findMany({
      // Сотрудник мог нажать «хочу на кофе» в боте, но в подбор он не идёт —
      // показывать его в списке участников значило бы обещать встречу
      where: { wantsMatch: true, user: { isStaff: false } },
      include: { user: true },
      orderBy: { updatedAt: "desc" },
    }),
    candidates(),
    // Кого менеджер может свести руками: все действующие резиденты, в том числе
    // ещё не заходившие в бота — таких знакомит сам менеджер, текст он берёт из пары
    prisma.user.findMany({
      where: { status: "active", isStaff: false, stage: { not: "left" } },
      select: {
        id: true, firstName: true, lastName: true, username: true, phone: true,
        bizField: true, mmGroup: true, telegramId: true,
        networkingProfile: { select: { wantsMatch: true } },
      },
      orderBy: { firstName: "asc" },
    }),
  ]);

  return NextResponse.json({
    matches: matches.map(m => ({
      id: m.id,
      status: m.status,
      reason: m.reason,
      introA: m.introA,
      introB: m.introB,
      createdAt: m.createdAt,
      introducedAt: m.introducedAt,
      rating: m.rating,
      ratingNote: m.ratingNote,
      a: { id: m.a.id, name: `${m.a.firstName}${m.a.lastName ? " " + m.a.lastName : ""}`, username: m.a.username, bizField: m.a.bizField },
      b: { id: m.b.id, name: `${m.b.firstName}${m.b.lastName ? " " + m.b.lastName : ""}`, username: m.b.username, bizField: m.b.bizField },
    })),
    participants: participants.map(p => ({
      id: p.userId,
      name: `${p.user.firstName}${p.user.lastName ? " " + p.user.lastName : ""}`,
      username: p.user.username,
      bizField: p.user.bizField,
      interest: p.interest,
      hasProfile: !!p.user.bizField || !!p.user.about,
      joinedAt: p.updatedAt,
    })),
    freeCount: free.length,
    residents: residents.map(u => ({
      id: u.id,
      name: `${u.firstName}${u.lastName ? " " + u.lastName : ""}`,
      username: u.username,
      phone: u.phone,
      bizField: u.bizField,
      mmGroup: u.mmGroup,
      inNetworking: !!u.networkingProfile?.wantsMatch,
      // Нет Telegram ID — бот написать не сможет, знакомство передаёт менеджер
      inBot: !!u.telegramId,
    })),
  });
}

/** Запуск подбора. Долгая операция: модель читает все анкеты разом */
export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("coffee");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));

  // Пара, собранная менеджером: модели тут делать нечего, кроме текстов знакомства
  if (body.aUserId && body.bUserId) {
    try {
      const result = await proposeManual(
        String(body.aUserId), String(body.bUserId), String(body.reason ?? ""),
        { alreadyMet: body.alreadyMet === true }
      );
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
      return NextResponse.json({
        considered: 2, created: 1, manual: true, note: result.note,
        pairs: [{ id: result.id, aName: result.aName, bName: result.bName, reason: "" }],
      });
    } catch (e) {
      return NextResponse.json({ error: `Не удалось составить пару: ${(e as Error).message}` }, { status: 502 });
    }
  }

  const onlyUserId = body.userId ? String(body.userId) : undefined;

  try {
    const result = await proposeMatches({ onlyUserId });
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: `Подбор не удался: ${(e as Error).message}` }, { status: 502 });
  }
}
