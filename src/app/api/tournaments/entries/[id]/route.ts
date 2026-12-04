import { NextRequest, NextResponse } from "next/server";
import { denyUnlessSection } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { STATUSES, TournamentError, sendRequisites, confirmPayment, rejectReceipt } from "@/lib/tournament";

/**
 * Действия с заявкой из панели — то же, что кнопки организатора в боте:
 * { action: "requisites", kind: "resident" | "guest" } — реквизиты и QR;
 * { action: "confirm" } — оплата подтверждена; { action: "badReceipt" } — чек не подходит.
 * Без action — правка статуса и заметки, участнику ничего не пишем.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await denyUnlessSection("tournaments");
  if (denied) return denied;
  const { id } = await params;
  const b = await req.json().catch(() => ({}));
  try {
    if (b.action === "requisites") {
      if (b.kind !== "resident" && b.kind !== "guest") return NextResponse.json({ error: "Выберите взнос" }, { status: 400 });
      return NextResponse.json(await sendRequisites(id, b.kind));
    }
    if (b.action === "confirm") return NextResponse.json(await confirmPayment(id));
    if (b.action === "badReceipt") return NextResponse.json(await rejectReceipt(id));
  } catch (e) {
    if (e instanceof TournamentError) return NextResponse.json({ error: e.message }, { status: 409 });
    throw e;
  }
  const data: Record<string, unknown> = {};
  if (typeof b.status === "string") {
    if (!STATUSES.includes(b.status)) return NextResponse.json({ error: "Неизвестный статус" }, { status: 400 });
    data.status = b.status;
    if (b.status === "paid") data.paidAt = new Date();
  }
  if (typeof b.note === "string") data.note = b.note.slice(0, 2000);
  if (typeof b.statusReason === "string") data.statusReason = b.statusReason.slice(0, 300);
  const entry = await prisma.tournamentEntry.update({ where: { id }, data }).catch(() => null);
  if (!entry) return NextResponse.json({ error: "Заявка не найдена" }, { status: 404 });
  return NextResponse.json(entry);
}
