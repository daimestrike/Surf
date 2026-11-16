import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { inviteLink } from "@/lib/invite";

/**
 * Заявки на доступ и общая ссылка клуба.
 *
 * Заявку заводит бот, когда ему пишет человек, которого нет в базе. У заявки
 * уже есть настоящий Telegram ID — менеджеру остаётся нажать «Впустить».
 */
export async function GET() {
  const sectionDenied = await denyUnlessSection("groups");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Ссылки ведут в клубного бота: именно в нём человек становится резидентом
  const [requests, club] = await Promise.all([
    prisma.joinRequest.findMany({ where: { status: "new" }, orderBy: { createdAt: "desc" } }),
    prisma.bot.findFirst({ where: { isPrimary: true } }),
  ]);

  return NextResponse.json({
    requests,
    // Одну ссылку можно кинуть в чат клуба или разослать всем из списка сразу
    clubLink: club?.username && club?.joinCode
      ? inviteLink(club.username, club.joinCode)
      : null,
    botUsername: club?.username ?? "",
  });
}
