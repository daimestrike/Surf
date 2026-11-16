import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const sectionDenied = await denyUnlessSection("events");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const categories = await prisma.eventCategory.findMany({ orderBy: { name: "asc" } });
  return NextResponse.json(categories);
}
