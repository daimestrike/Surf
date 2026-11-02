import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { approveJoinRequest, rejectJoinRequest } from "@/lib/join-requests";

/**
 * Решение по заявке из панели.
 *
 * Сама логика лежит в lib/join-requests: тем же самым занимается кнопка
 * «Впустить» в Telegram у менеджера, и расходиться этим двум путям нельзя.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("groups");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const { action, userId } = await req.json();

  if (action === "reject") {
    const result = await rejectJoinRequest(id);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 404 });
    return NextResponse.json({ ok: true });
  }

  if (action !== "approve") {
    return NextResponse.json({ error: "Неизвестное действие" }, { status: 400 });
  }

  const result = await approveJoinRequest(id, { userId });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 404 });

  return NextResponse.json({
    user: result.user,
    ...(result.alreadyExisted ? { alreadyExisted: true } : { matchedCard: !!result.matchedCard }),
    // Панель предупредит, если кнопка «Запустить бота» до человека не дошла
    ...(result.notified === false ? { notified: false, notifyError: result.notifyError } : {}),
  });
}
