import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";

export async function GET() {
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
    await prisma.$transaction(async (tx) => {
      // Записи на мероприятия: пара (пользователь, мероприятие) уникальна,
      // поэтому пересечения не переносим, а удаляем у дубля
      const keepEventIds = new Set(
        (await tx.eventRegistration.findMany({ where: { userId: keepId }, select: { eventId: true } }))
          .map(r => r.eventId)
      );
      for (const reg of await tx.eventRegistration.findMany({ where: { userId: deleteId } })) {
        if (keepEventIds.has(reg.eventId)) await tx.eventRegistration.delete({ where: { id: reg.id } });
        else await tx.eventRegistration.update({ where: { id: reg.id }, data: { userId: keepId } });
      }

      // Анкета нетворкинга — одна на резидента; из-за неё объединение и падало
      const delProfile = await tx.networkingProfile.findUnique({ where: { userId: deleteId } });
      if (delProfile) {
        const keepProfile = await tx.networkingProfile.findUnique({ where: { userId: keepId } });
        if (keepProfile) await tx.networkingProfile.delete({ where: { userId: deleteId } });
        else await tx.networkingProfile.update({ where: { userId: deleteId }, data: { userId: keepId } });
      }

      await tx.payment.updateMany({ where: { userId: deleteId }, data: { userId: keepId } });
      await tx.invoice.updateMany({ where: { userId: deleteId }, data: { userId: keepId } });
      await tx.dialog.updateMany({ where: { userId: deleteId }, data: { userId: keepId } });
      await tx.broadcastRecipient.updateMany({ where: { userId: deleteId }, data: { userId: keepId } });
      await tx.groupMember.updateMany({ where: { userId: deleteId }, data: { userId: keepId } });
      await tx.user.updateMany({ where: { duplicateOfId: deleteId }, data: { duplicateOfId: keepId } });

      await tx.user.delete({ where: { id: deleteId } });
      await tx.user.update({ where: { id: keepId }, data: { isDuplicate: false, duplicateOfId: null } });
    });
  } catch (e) {
    console.error("merge duplicates error:", e);
    return NextResponse.json({ error: `Не удалось объединить: ${(e as Error).message}` }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
