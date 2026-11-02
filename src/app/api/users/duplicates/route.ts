import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { mergeUsers } from "@/lib/merge-users";

export async function GET() {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  try {
  const session = await getSession();
  if (!session) return NextResponse.json({ markedDuplicates: [], potentialDuplicates: [] });


  const duplicates = await prisma.user.findMany({
    where: { isDuplicate: true },
    include: { },
  });

  // Также ищем потенциальные дубли — одинаковые имя+фамилия
  const allUsers = await prisma.user.findMany({
    select: { id: true, firstName: true, lastName: true, telegramId: true, username: true, isDuplicate: true },
  });

  const groups = new Map<string, typeof allUsers>();
  for (const u of allUsers) {
    const key = `${u.firstName.toLowerCase()}:${(u.lastName || "").toLowerCase()}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(u);
  }

  const potentialDupes = [...groups.values()].filter(g => g.length > 1);

  return NextResponse.json({ markedDuplicates: duplicates, potentialDuplicates: potentialDupes });
  } catch(e) {
    console.error("duplicates GET error:", e);
    return NextResponse.json({ markedDuplicates: [], potentialDuplicates: [] });
  }
}

/** Объединить дубли: оставить одного, удалить второго */
export async function POST(req: Request) {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { keepId, deleteId } = await req.json();

  if (!keepId || !deleteId) return NextResponse.json({ error: "Не выбраны карточки для объединения" }, { status: 400 });
  if (keepId === deleteId) return NextResponse.json({ error: "Это одна и та же карточка" }, { status: 400 });

  const [keep, del] = await Promise.all([
    prisma.user.findUnique({ where: { id: keepId } }),
    prisma.user.findUnique({ where: { id: deleteId } }),
  ]);
  if (!keep || !del) return NextResponse.json({ error: "Карточка не найдена" }, { status: 404 });

  try {
    // Все связи дубля — в lib/merge-users: там полный список по схеме
    await prisma.$transaction(tx => mergeUsers(tx, keepId, deleteId), { timeout: 30_000 });
  } catch (e) {
    console.error("merge duplicates error:", e);
    // Сырой текст Prisma («Invalid prisma.user.delete() invocation…») менеджеру
    // ничего не говорит — показываем понятное, подробности остаются в логе
    const message = (e as Error).message;
    const known = message.startsWith("У обеих карточек");
    return NextResponse.json(
      { error: known ? message : "Не удалось перенести всё с карточки-дубля. Карточки не изменены — ни одна не удалена. Сообщите разработчику, подробности в логе сервера." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}
