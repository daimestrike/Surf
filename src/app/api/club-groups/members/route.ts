import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { adminNameOf } from "@/lib/admin-name";
import { addUserToGroup, removeUserFromGroup } from "@/lib/club-groups";

/** Добавление или выход из конкретной группы — другие группы остаются. */
export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("club_groups");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  if (!b || typeof b !== "object" || Array.isArray(b)) return NextResponse.json({ error: "Некорректный запрос" }, { status: 400 });
  const userId = typeof b.userId === "string" ? b.userId.trim() : "";
  const groupId = typeof b.groupId === "string" ? b.groupId.trim() : "";
  const action = b.action ?? "add";
  if (!userId) return NextResponse.json({ error: "Не указан резидент" }, { status: 400 });
  if (!groupId) return NextResponse.json({ error: "Не указана группа" }, { status: 400 });
  if (action !== "add" && action !== "remove") return NextResponse.json({ error: "Неизвестное действие" }, { status: 400 });
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!user) return NextResponse.json({ error: "Резидент не найден" }, { status: 404 });
  const group = await prisma.clubGroup.findUnique({ where: { id: groupId }, select: { isActive: true } });
  if (!group) return NextResponse.json({ error: "Группа не найдена" }, { status: 404 });
  if (action === "add" && !group.isActive) return NextResponse.json({ error: "Группа выключена — добавление недоступно" }, { status: 400 });
  const by = await adminNameOf(session);
  if (action === "remove") await removeUserFromGroup(userId, groupId);
  else await addUserToGroup(userId, groupId, `${by}${b.note ? `: ${String(b.note).trim()}` : ""}`);
  return NextResponse.json({ ok: true });
}
