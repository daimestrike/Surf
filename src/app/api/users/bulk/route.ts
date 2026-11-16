import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { denyUnlessSection, getSession } from "@/lib/auth";
import { applyBulk, parseBulkAction, MAX_BULK } from "@/lib/bulk-users";

/** Массовое действие над выбранными в списке резидентами. Логика — в lib/bulk-users */
export async function POST(req: NextRequest) {
  // Массовые действия — тот же раздел «Резиденты»: закрыт он — закрыты и они
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const ids = Array.isArray(body.ids) ? body.ids.filter((x: unknown): x is string => typeof x === "string") : [];
  if (ids.length === 0) return NextResponse.json({ error: "Никто не выбран" }, { status: 400 });
  if (ids.length > MAX_BULK) return NextResponse.json({ error: `За раз — не больше ${MAX_BULK} человек` }, { status: 400 });

  const action = parseBulkAction(body.action);
  if ("error" in action) return NextResponse.json({ error: action.error }, { status: 400 });

  const admin = await prisma.admin.findUnique({ where: { id: session.id }, select: { name: true } });
  try {
    return NextResponse.json(await applyBulk(ids, action, admin?.name ?? ""));
  } catch (e) {
    console.error("bulk users error:", e);
    return NextResponse.json({ error: (e as Error).message || "Не удалось выполнить действие" }, { status: 500 });
  }
}
