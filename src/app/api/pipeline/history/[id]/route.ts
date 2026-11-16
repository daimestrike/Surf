import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

/**
 * Правка записи в истории стадий.
 *
 * Историю заводит система, но даты в ней часто расходятся с жизнью: человек
 * вышел в марте, а отметили в мае; заявку перевели задним числом. Поэтому дату
 * и примечание записи можно поправить, а ошибочную — удалить.
 *
 * Две записи особенные, и вместе с ними двигаются даты в карточке резидента:
 *  - последний переход в «вышел» задаёт `leftAt`;
 *  - самая ранняя запись — это вход в клуб, она задаёт `joinedAt`.
 * Так правка «даты выхода в истории» меняет и то, что видно в шапке карточки,
 * а не оставляет два разных ответа на один вопрос.
 */

/** Дата из <input type="date"> или ISO. Время берём из прежней записи — порядок внутри дня сохраняется */
function parseWhen(raw: unknown, previous: Date): Date | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (day) {
    const d = new Date(previous);
    d.setFullYear(+day[1], +day[2] - 1, +day[3]);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Переносим дату в карточку: выход — из последней записи «вышел», вход — из самой ранней */
async function syncUserDates(userId: string) {
  const [first, lastLeft, user] = await Promise.all([
    prisma.stageLog.findFirst({ where: { userId }, orderBy: { createdAt: "asc" } }),
    prisma.stageLog.findFirst({ where: { userId, to: "left" }, orderBy: { createdAt: "desc" } }),
    prisma.user.findUnique({ where: { id: userId }, select: { stage: true } }),
  ]);
  const data: { joinedAt?: Date; leftAt?: Date | null } = {};
  if (first) data.joinedAt = first.createdAt;
  if (user?.stage === "left") data.leftAt = lastLeft?.createdAt ?? null;
  if (Object.keys(data).length) await prisma.user.update({ where: { id: userId }, data });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("pipeline");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const log = await prisma.stageLog.findUnique({ where: { id } });
  if (!log) return NextResponse.json({ error: "Запись не найдена" }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  const data: { createdAt?: Date; note?: string } = {};

  if (body.createdAt !== undefined) {
    const when = parseWhen(body.createdAt, log.createdAt);
    if (!when) return NextResponse.json({ error: "Дата указана неверно" }, { status: 400 });
    if (when.getTime() > Date.now() + 86_400_000) {
      return NextResponse.json({ error: "Дата в будущем — история так не бывает" }, { status: 400 });
    }
    data.createdAt = when;
  }
  if (body.note !== undefined) data.note = String(body.note).trim().slice(0, 500);

  if (Object.keys(data).length === 0) return NextResponse.json({ error: "Нечего менять" }, { status: 400 });

  const updated = await prisma.stageLog.update({ where: { id }, data });
  if (log.userId) await syncUserDates(log.userId);
  return NextResponse.json(updated);
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("pipeline");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const log = await prisma.stageLog.findUnique({ where: { id } });
  if (!log) return NextResponse.json({ error: "Запись не найдена" }, { status: 404 });

  await prisma.stageLog.delete({ where: { id } });
  if (log.userId) await syncUserDates(log.userId);
  return NextResponse.json({ ok: true });
}
