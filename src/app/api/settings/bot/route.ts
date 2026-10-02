import { NextRequest, NextResponse } from "next/server";
import path from "path";
import { prisma } from "@/lib/prisma";
import { getSession, denyUnlessSuperAdmin } from "@/lib/auth";

/**
 * Настройки приложения, общие для всех ботов.
 *
 * Всё, что относится к конкретному боту — токен, имя, кнопки, промт, получатель
 * уведомлений — переехало в /api/bots: этих настроек теперь по комплекту на бота.
 */
async function getSettings() {
  return prisma.botSettings.upsert({
    where: { id: "singleton" },
    update: {},
    create: { id: "singleton" },
  });
}

/** Путь к файлу базы — нужен для честной инструкции по восстановлению бэкапа */
function getDbPath() {
  const url = process.env.DATABASE_URL || "file:./dev.db";
  const filePath = url.replace("file:", "");
  return path.isAbsolute(filePath) ? filePath : path.join(process.cwd(), filePath);
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const settings = await getSettings();
  return NextResponse.json({
    googleCalendarIcsUrl: settings.googleCalendarIcsUrl,
    dbPath: getDbPath(),
  });
}

export async function PATCH(req: NextRequest) {
  const denied = await denyUnlessSuperAdmin("Изменение общих настроек");
  if (denied) return denied;

  const body = await req.json();
  const data: Record<string, string> = {};
  if (body.googleCalendarIcsUrl !== undefined) {
    data.googleCalendarIcsUrl = String(body.googleCalendarIcsUrl).trim();
  }

  const settings = await prisma.botSettings.upsert({
    where: { id: "singleton" },
    update: data,
    create: { id: "singleton", ...data },
  });

  return NextResponse.json({
    googleCalendarIcsUrl: settings.googleCalendarIcsUrl,
    dbPath: getDbPath(),
  });
}
