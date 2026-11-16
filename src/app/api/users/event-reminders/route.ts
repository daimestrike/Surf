import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

const select = { id: true, firstName: true, lastName: true, username: true, phone: true, bizField: true, eventRemindersOff: true } as const;

/** Кому из резидентов бот напоминает о мероприятиях — список с индивидуальными выключателями */
export async function GET() {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const users = await prisma.user.findMany({
    where: { status: "active", isStaff: false, isDuplicate: false, stage: { not: "left" } },
    orderBy: [{ eventRemindersOff: "desc" }, { firstName: "asc" }, { lastName: "asc" }],
    select,
  });
  return NextResponse.json(users);
}

/** PATCH { id, off } — выключить или включить напоминания одному резиденту */
export async function PATCH(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const id = String(body.id ?? "");
  if (!id || typeof body.off !== "boolean") return NextResponse.json({ error: "Нужны id резидента и значение" }, { status: 400 });
  const user = await prisma.user.findUnique({ where: { id }, select: { id: true } });
  if (!user) return NextResponse.json({ error: "Резидент не найден" }, { status: 404 });
  return NextResponse.json(await prisma.user.update({ where: { id }, data: { eventRemindersOff: body.off }, select }));
}
