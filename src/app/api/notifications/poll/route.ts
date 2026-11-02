import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";

// Лёгкий эндпоинт для поллинга уведомлений — только нужные данные
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const [needsManagerDialogs, recentUsers] = await Promise.all([
    prisma.dialog.findMany({
      where: { status: "needs_manager" },
      select: {
        id: true,
        updatedAt: true,
        user: { select: { firstName: true, lastName: true } },
        messages: { orderBy: { createdAt: "desc" }, take: 1, select: { text: true } },
      },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.user.findMany({
      orderBy: { createdAt: "desc" },
      take: 1,
      select: { id: true, firstName: true, lastName: true, createdAt: true },
    }),
  ]);

  return NextResponse.json({
    needsManagerDialogs: (session.sections.includes("dialogs") ? needsManagerDialogs : []).map(d => ({
      id: d.id,
      updatedAt: d.updatedAt,
      userName: `${d.user.firstName}${d.user.lastName ? " " + d.user.lastName : ""}`,
      lastMessage: d.messages[0]?.text ?? "",
    })),
    latestUserId: session.sections.includes("users") ? recentUsers[0]?.id ?? null : null,
    latestUserName: session.sections.includes("users") && recentUsers[0] ? `${recentUsers[0].firstName}${recentUsers[0].lastName ? " " + recentUsers[0].lastName : ""}` : null,
  });
}
