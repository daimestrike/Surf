import { denyUnlessSection, getSession, denyUnlessSuperAdmin } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getBotToken } from "@/lib/bot-token";

/** Адрес API считаем на каждый запрос: токен можно поменять из панели */
const tg = async () => `https://api.telegram.org/bot${await getBotToken()}`;

export async function GET() {
  const sectionDenied = await denyUnlessSection("groups");
  if (sectionDenied) return sectionDenied;
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const groups = await prisma.telegramGroup.findMany({
      orderBy: { addedAt: "desc" },
    });

    const result = await Promise.all(groups.map(async g => {
      const [total, linked] = await Promise.all([
        prisma.groupMember.count({ where: { chatId: g.chatId, status: { not: "left" } } }),
        prisma.groupMember.count({ where: { chatId: g.chatId, status: { not: "left" }, userId: { not: null } } }),
      ]);
      return { ...g, memberCount: total, linkedCount: linked };
    }));

    return NextResponse.json(result);
  } catch (e) {
    console.error("groups GET:", e);
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

/** Ручное добавление группы по chat_id */
export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("groups");
  if (sectionDenied) return sectionDenied;
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { chatId } = await req.json();
    if (!chatId) return NextResponse.json({ error: "Укажите Chat ID группы" }, { status: 400 });

    // Получаем инфо о чате из Telegram
    const tgRes = await fetch(`${await tg()}/getChat?chat_id=${String(chatId).trim()}`);
    const tgData = await tgRes.json();

    if (!tgData.ok) {
      return NextResponse.json({ error: `Telegram: ${tgData.description}` }, { status: 400 });
    }

    const chat = tgData.result;

    // Раньше ID пользователя или чата без названия ронял запрос в 500
    // с сырым текстом ошибки Prisma
    if (!["group", "supergroup", "channel"].includes(chat.type)) {
      return NextResponse.json(
        { error: `Это не группа, а чат типа «${chat.type}». Нужен ID группы или канала — он начинается с минуса.` },
        { status: 400 }
      );
    }
    if (!chat.title) {
      return NextResponse.json({ error: "У этого чата нет названия — вероятно, указан не тот ID" }, { status: 400 });
    }
    const group = await prisma.telegramGroup.upsert({
      where: { chatId: String(chat.id) },
      update: { title: chat.title, type: chat.type, isActive: true, updatedAt: new Date() },
      create: { chatId: String(chat.id), title: chat.title, type: chat.type },
    });

    // Получаем администраторов
    const adminsRes = await fetch(`${await tg()}/getChatAdministrators?chat_id=${chatId}`);
    const adminsData = await adminsRes.json();
    let syncedCount = 0;

    if (adminsData.ok) {
      for (const member of adminsData.result) {
        if (member.user.is_bot) continue;
        const telegramId = String(member.user.id);
        const user = await prisma.user.findUnique({ where: { telegramId } });

        await prisma.groupMember.upsert({
          where: { chatId_telegramId: { chatId: String(chat.id), telegramId } },
          update: {
            username: member.user.username,
            firstName: member.user.first_name,
            lastName: member.user.last_name ?? null,
            status: member.status === "creator" ? "creator" : "admin",
            userId: user?.id,
            seenAt: new Date(),
          },
          create: {
            chatId: String(chat.id),
            telegramId,
            username: member.user.username,
            firstName: member.user.first_name,
            lastName: member.user.last_name ?? null,
            isBot: false,
            status: member.status === "creator" ? "creator" : "admin",
            userId: user?.id,
          },
        });
        syncedCount++;
      }
    }

    // Обновляем счётчик
    const memberCount = await prisma.groupMember.count({ where: { chatId: String(chat.id), status: { not: "left" } } });
    await prisma.telegramGroup.update({
      where: { chatId: String(chat.id) },
      data: { memberCount },
    });

    return NextResponse.json({ group, syncedAdmins: syncedCount });
  } catch (e) {
    console.error("groups POST:", e);
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

/** Синхронизировать участников группы из Telegram */
export async function PATCH(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("groups");
  if (sectionDenied) return sectionDenied;
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { chatId } = await req.json();

    // Получаем актуальных администраторов
    const adminsRes = await fetch(`${await tg()}/getChatAdministrators?chat_id=${chatId}`);
    const adminsData = await adminsRes.json();

    if (!adminsData.ok) {
      return NextResponse.json({ error: adminsData.description }, { status: 400 });
    }

    let synced = 0;
    for (const member of adminsData.result) {
      if (member.user.is_bot) continue;
      const telegramId = String(member.user.id);
      const user = await prisma.user.findUnique({ where: { telegramId } });

      await prisma.groupMember.upsert({
        where: { chatId_telegramId: { chatId, telegramId } },
        update: {
          username: member.user.username,
          firstName: member.user.first_name,
          lastName: member.user.last_name ?? null,
          status: member.status === "creator" ? "creator" : "admin",
          userId: user?.id,
          seenAt: new Date(),
        },
        create: {
          chatId, telegramId,
          username: member.user.username,
          firstName: member.user.first_name,
          lastName: member.user.last_name ?? null,
          isBot: false,
          status: member.status === "creator" ? "creator" : "admin",
          userId: user?.id,
        },
      });
      synced++;
    }

    const memberCount = await prisma.groupMember.count({ where: { chatId, status: { not: "left" } } });
    await prisma.telegramGroup.update({ where: { chatId }, data: { memberCount, updatedAt: new Date() } });

    return NextResponse.json({ synced, total: memberCount });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

/** Удалить группу */
export async function DELETE(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("groups");
  if (sectionDenied) return sectionDenied;
  try {
    const denied = await denyUnlessSuperAdmin("Удаление групп");
    if (denied) return denied;

    const { chatId } = await req.json();
    if (!chatId) return NextResponse.json({ error: "Не указана группа" }, { status: 400 });

    await prisma.groupMember.deleteMany({ where: { chatId } });
    await prisma.telegramGroup.delete({ where: { chatId } });

    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("groups DELETE:", e);
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
