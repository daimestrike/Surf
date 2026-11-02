import { denyUnlessSection } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";

export async function GET() {
  const sectionDenied = await denyUnlessSection("pipeline");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await prisma.onboardingStep.findMany({ orderBy: [{ dayOffset: "asc" }, { order: "asc" }] }));
}

export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("pipeline");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  const title = String(b.title ?? "").trim();
  if (!title) return NextResponse.json({ error: "Укажите название шага" }, { status: 400 });
  const last = await prisma.onboardingStep.findFirst({ orderBy: { order: "desc" } });
  const step = await prisma.onboardingStep.create({
    data: {
      title,
      dayOffset: Math.max(0, Math.round(Number(b.dayOffset) || 0)),
      forWhom: b.forWhom === "resident" ? "resident" : "manager",
      message: String(b.message ?? "").trim(),
      order: (last?.order ?? 0) + 1,
    },
  });
  return NextResponse.json(step, { status: 201 });
}
