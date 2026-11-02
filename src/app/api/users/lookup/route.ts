import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getBotToken } from "@/lib/bot-token";

/** Адрес API считаем на каждый запрос: токен можно поменять из панели */
const tg = async () => `https://api.telegram.org/bot${await getBotToken()}`;

export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { query } = await req.json();
  if (!query?.trim()) return NextResponse.json({ error: "query обязателен" }, { status: 400 });

  const clean = query.trim().replace(/^@/, "");

  // 1. Сначала ищем в своей базе
  const localUser = await prisma.user.findFirst({
    where: {
      OR: [
        { username: clean },
        { username: `@${clean}` },
        { telegramId: clean },
        { firstName: { contains: clean } },
      ],
    },
  });

  if (localUser) {
    return NextResponse.json({
      found: true,
      source: "local",
      user: {
        telegramId: localUser.telegramId,
        firstName: localUser.firstName,
        lastName: localUser.lastName,
        username: localUser.username,
        alreadyResident: true,
      },
    });
  }

  // 2. Ищем в GroupMember (видел в группах)
  const groupMember = await prisma.groupMember.findFirst({
    where: {
      OR: [
        { username: clean },
        { telegramId: clean },
      ],
    },
  });

  if (groupMember) {
    return NextResponse.json({
      found: true,
      source: "group",
      user: {
        telegramId: groupMember.telegramId,
        firstName: groupMember.firstName,
        lastName: groupMember.lastName,
        username: groupMember.username,
        alreadyResident: false,
      },
    });
  }

  // 3. Пробуем через Telegram API (работает только для публичных username)
  if (!/^\d+$/.test(clean)) {
    try {
      const tgRes = await fetch(`${await tg()}/getChat?chat_id=@${clean}`);
      const tgData = await tgRes.json();

      if (tgData.ok && tgData.result.type === "private") {
        const u = tgData.result;
        return NextResponse.json({
          found: true,
          source: "telegram",
          user: {
            telegramId: String(u.id),
            firstName: u.first_name || clean,
            lastName: u.last_name || null,
            username: u.username || clean,
            alreadyResident: false,
          },
        });
      }
    } catch {
      // Telegram не нашёл
    }
  }

  return NextResponse.json({
    found: false,
    hint: "Пользователь не найден. Попробуйте числовой Telegram ID — его видит сам пользователь написав /start боту.",
  });
}
