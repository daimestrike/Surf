import { denyUnlessSection, getSession, denyUnlessSuperAdmin } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getNextRun, parseMskInput } from "@/lib/broadcast-engine";
import { sanitizeTelegramHtml, isEmptyHtml } from "@/lib/tg-html";
import { checkBroadcastButtons } from "@/lib/broadcast-buttons-check";

export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("broadcasts");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;

  const broadcast = await prisma.broadcast.findUnique({
    where: { id },
    include: {
      recipients: { include: { user: { select: { firstName: true, lastName: true, telegramId: true, username: true } } } },
      logs: { orderBy: { sentAt: "desc" }, take: 100 },
    },
  });

  if (!broadcast) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(broadcast);
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("broadcasts");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = await req.json();

  const current = await prisma.broadcast.findUnique({ where: { id } });
  if (!current) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (current.status === "running") {
    return NextResponse.json({ error: "Рассылка выполняется, изменить нельзя" }, { status: 409 });
  }

  const data: Prisma.BroadcastUpdateInput = {};
  if (body.name !== undefined) data.name = body.name;
  if (body.message !== undefined) {
    const safe = sanitizeTelegramHtml(String(body.message));
    if (isEmptyHtml(safe) && !current.videoNoteId && current.images === "[]") return NextResponse.json({ error: "Текст рассылки пустой" }, { status: 400 });
    data.message = safe;
  }

  if (body.buttons !== undefined) {
    const checked = await checkBroadcastButtons(body.buttons, current.botId);
    if ("error" in checked) return NextResponse.json({ error: checked.error }, { status: 400 });
    data.buttons = JSON.stringify(checked.buttons);
  }

  // Пауза / возобновление
  if (body.status === "paused") {
    data.status = "paused";
  } else if (body.status === "resume") {
    if (current.scheduleType === "trigger") {
      data.status = "armed";
    } else if (current.scheduleType === "recurring" && current.recurringCron) {
      data.status = "scheduled";
      data.nextRunAt = getNextRun(current.recurringCron);
    } else if (current.scheduledAt && current.scheduledAt > new Date()) {
      data.status = "scheduled";
      data.nextRunAt = current.scheduledAt;
    } else {
      // Время уже прошло — возвращаем в черновики, отправлять решает админ
      data.status = "draft";
      data.nextRunAt = null;
    }
  } else if (body.status !== undefined) {
    data.status = body.status;
  }

  // Перенос разовой рассылки на другое время
  if (body.scheduledAt !== undefined) {
    const at = body.scheduledAt ? parseMskInput(body.scheduledAt) : null;
    data.scheduledAt = at;
    data.nextRunAt = at;
    data.scheduleType = "scheduled";
    if (data.status === undefined) data.status = "scheduled";
  }

  // Смена расписания повторяющейся рассылки
  if (body.recurringCron !== undefined && body.recurringCron) {
    data.recurringCron = body.recurringCron;
    data.recurringDesc = body.recurringDesc ?? null;
    data.scheduleType = "recurring";
    data.nextRunAt = getNextRun(body.recurringCron);
    if (data.status === undefined) data.status = "scheduled";
  }

  // Смена события у триггерной рассылки
  if (body.triggerType !== undefined && body.triggerType) {
    data.triggerType = body.triggerType;
    data.scheduleType = "trigger";
    data.nextRunAt = null;
    if (data.status === undefined) data.status = "armed";
  }

  const broadcast = await prisma.broadcast.update({ where: { id }, data });

  return NextResponse.json(broadcast);
}

export async function DELETE(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("broadcasts");
  if (sectionDenied) return sectionDenied;
  const denied = await denyUnlessSuperAdmin("Удаление рассылок");
  if (denied) return denied;
  const { id } = await params;

  await prisma.broadcast.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
