import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { formatMsk } from "@/lib/msk";
import { getBotToken } from "@/lib/bot-token";
import { makeBackup } from "@/lib/backup";

// GET /api/backup — скачать бэкап
export async function GET() {
  const session = await requireAuth("super_admin");
  if (!session) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const backup = await makeBackup();
  if (!backup) return NextResponse.json({ error: "Файл базы не найден" }, { status: 404 });

  return new NextResponse(new Uint8Array(backup.data), {
    headers: {
      "Content-Type": backup.contentType,
      "Content-Disposition": `attachment; filename="${backup.fileName}"`,
      "Content-Length": String(backup.data.length),
    },
  });
}

// POST /api/backup — отправить бэкап в Telegram
export async function POST() {
  const session = await requireAuth("super_admin");
  if (!session) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  // Бэкап уходит менеджеру клубного бота — он же владелец базы
  const botToken = await getBotToken();
  if (!botToken) {
    return NextResponse.json({ error: "Токен бота не задан" }, { status: 400 });
  }

  const { prisma } = await import("@/lib/prisma");
  const club = await prisma.bot.findFirst({ where: { isPrimary: true } });
  const { parseManagerIds } = await import("@/lib/notify-manager");
  const ids = parseManagerIds(club?.managerTelegramId);
  if (!ids.length) {
    return NextResponse.json({ error: "Telegram ID менеджера не указан в настройках клубного бота" }, { status: 400 });
  }

  const backup = await makeBackup();
  if (!backup) return NextResponse.json({ error: "Файл базы не найден" }, { status: 404 });

  // Каждому получателю уведомлений клубного бота; хватит, если дошло хоть одному
  const errors: string[] = [];
  for (const chatId of ids) {
    const form = new FormData();
    form.append("chat_id", chatId);
    // Дата в МСК: сервер работает в UTC, и подпись показывала время на 3 часа меньше
    form.append(
      "caption",
      `🗄 Бэкап WBSurf${backup.withFiles ? " (база и файлы)" : " (только база)"}\n` +
      `📅 ${formatMsk(new Date())} МСК\n💾 ${(backup.data.length / 1024).toFixed(1)} KB`
    );
    form.append("document", new Blob([new Uint8Array(backup.data)], { type: backup.contentType }), backup.fileName);
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendDocument`, { method: "POST", body: form });
    const data = await res.json().catch(() => ({}));
    if (!data.ok) errors.push(`${chatId}: ${data.description || "Telegram API error"}`);
  }
  if (errors.length === ids.length) {
    return NextResponse.json({ error: errors.join("; ") }, { status: 500 });
  }

  return NextResponse.json({ ok: true, filename: backup.fileName });
}
