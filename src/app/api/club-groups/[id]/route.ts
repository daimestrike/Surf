import { denyUnlessSection, getSession, denyUnlessSuperAdmin } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

const KINDS = ["mastermind", "city", "special"];

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("club_groups");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const b = await req.json().catch(() => ({}));
  const data: Record<string, unknown> = {};
  if (b.name !== undefined) {
    const name = String(b.name).trim();
    if (!name) return NextResponse.json({ error: "Название не может быть пустым" }, { status: 400 });
    data.name = name;
  }
  if (b.kind !== undefined && KINDS.includes(b.kind)) data.kind = b.kind;
  for (const k of ["city", "description", "calendarTag"] as const) if (typeof b[k] === "string") data[k] = b[k].trim();
  if (b.curatorId !== undefined) data.curatorId = b.curatorId ? String(b.curatorId) : null;
  if (b.telegramChatId !== undefined) data.telegramChatId = b.telegramChatId ? String(b.telegramChatId) : null;
  if (typeof b.isActive === "boolean") data.isActive = b.isActive;
  if (typeof b.order === "number") data.order = b.order;
  const g = await prisma.clubGroup.update({ where: { id }, data });
  return NextResponse.json(g);
}

/** Удаление — только пустой группы. С составом её лучше выключить: история переводов останется */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("club_groups");
  if (sectionDenied) return sectionDenied;
  const denied = await denyUnlessSuperAdmin("Удаление группы");
  if (denied) return denied;
  const { id } = await params;
  const members = await prisma.groupMembership.count({ where: { groupId: id, to: null } });
  if (members > 0) return NextResponse.json({ error: `В группе ${members} чел. — сначала переведите их или выключите группу` }, { status: 409 });
  await prisma.clubGroup.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
