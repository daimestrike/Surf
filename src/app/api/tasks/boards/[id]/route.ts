import { denyUnlessSection, getSession, denyUnlessSuperAdmin } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { deleteBoard } from "@/lib/task-board";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("tasks");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const b = await req.json().catch(() => ({}));
  const name = String(b.name ?? "").trim().slice(0, 80);
  if (!name) return NextResponse.json({ error: "Назовите доску" }, { status: 400 });
  return NextResponse.json(await prisma.taskBoard.update({ where: { id }, data: { name } }));
}

/** Доску удаляет супер-админ; задачи с неё переезжают на первую доску */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("tasks");
  if (sectionDenied) return sectionDenied;
  const denied = await denyUnlessSuperAdmin("Удаление доски");
  if (denied) return denied;
  const { id } = await params;
  try { await deleteBoard(id); } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }
  return NextResponse.json({ ok: true });
}
