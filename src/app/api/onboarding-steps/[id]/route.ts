import { denyUnlessSection } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("pipeline");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const b = await req.json().catch(() => ({}));
  const data: Record<string, unknown> = {};
  if (typeof b.title === "string" && b.title.trim()) data.title = b.title.trim();
  if (b.dayOffset !== undefined) data.dayOffset = Math.max(0, Math.round(Number(b.dayOffset) || 0));
  if (b.forWhom === "resident" || b.forWhom === "manager") data.forWhom = b.forWhom;
  if (typeof b.message === "string") data.message = b.message.trim();
  if (typeof b.isActive === "boolean") data.isActive = b.isActive;
  return NextResponse.json(await prisma.onboardingStep.update({ where: { id }, data }));
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("pipeline");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  await prisma.onboardingStep.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
