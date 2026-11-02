import { denyUnlessSection } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";

export async function GET() {
  const sectionDenied = await denyUnlessSection("pipeline");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await prisma.reasonOption.findMany({ orderBy: [{ scope: "asc" }, { order: "asc" }] }));
}

export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("pipeline");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  const scope = b.scope === "leave" ? "leave" : "reject";
  const label = String(b.label ?? "").trim();
  if (!label) return NextResponse.json({ error: "Укажите текст причины" }, { status: 400 });
  const last = await prisma.reasonOption.findFirst({ where: { scope }, orderBy: { order: "desc" } });
  return NextResponse.json(await prisma.reasonOption.create({ data: { scope, label, order: (last?.order ?? 0) + 1 } }), { status: 201 });
}
