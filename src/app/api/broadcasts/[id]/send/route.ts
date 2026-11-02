import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { executeBroadcast } from "@/lib/broadcast-engine";

export async function POST(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("broadcasts");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const result = await executeBroadcast(id);

  // Рассылку уже кто-то отправляет — сообщаем об этом явно, а не молча
  if (result.errors.some(e => e.includes("уже выполняется"))) {
    return NextResponse.json(result, { status: 409 });
  }

  return NextResponse.json(result);
}
