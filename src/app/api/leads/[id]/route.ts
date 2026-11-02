import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { adminNameOf } from "@/lib/admin-name";
import { moveLead, LEAD_STAGES, LEGAL_TYPES } from "@/lib/pipeline";
import { parseDateInput } from "@/lib/msk";
import { staffSelect, staffRef } from "@/lib/staff";

const include = {
  tariff: true,
  user: true,
  assignee: { select: staffSelect },
  targetGroup: { select: { id: true, name: true } },
  stageLogs: { orderBy: { createdAt: "desc" as const }, take: 30 },
  tasks: { orderBy: { dueAt: "asc" as const } },
};

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("pipeline");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const lead = await prisma.lead.findUnique({ where: { id }, include });
  if (!lead) return NextResponse.json({ error: "Заявка не найдена" }, { status: 404 });

  return NextResponse.json({ ...lead, assignee: staffRef(lead.assignee) });
}

/**
 * Изменение заявки. Смена стадии идёт через lib/pipeline — там журнал,
 * уведомления и превращение в резидента при оплате. Остальные поля — тут.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("pipeline");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const lead = await prisma.lead.findUnique({ where: { id } });
  if (!lead) return NextResponse.json({ error: "Заявка не найдена" }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  const data: Record<string, unknown> = {};

  if (typeof body.notes === "string") data.notes = body.notes;
  if (typeof body.meetingNote === "string") data.meetingNote = body.meetingNote.trim();
  if (typeof body.verifiedNote === "string") data.verifiedNote = body.verifiedNote.trim();
  if (typeof body.requisites === "string") data.requisites = body.requisites.trim();
  for (const k of ["legalName", "inn"] as const) {
    if (body[k] !== undefined) data[k] = String(body[k] ?? "").trim() || null;
  }
  if (body.legalType !== undefined) {
    data.legalType = LEGAL_TYPES.some(t => t.key === body.legalType) ? body.legalType : null;
  }
  if (body.verified !== undefined) {
    if (!["pending", "ok", "not_ok"].includes(body.verified)) return NextResponse.json({ error: "Неизвестный результат проверки" }, { status: 400 });
    data.verified = body.verified;
  }
  if (body.meetingAt !== undefined) {
    const d = parseDateInput(body.meetingAt);
    if (body.meetingAt && !d) return NextResponse.json({ error: "Некорректная дата встречи" }, { status: 400 });
    data.meetingAt = d;
  }
  if (body.targetGroupId !== undefined) data.targetGroupId = body.targetGroupId ? String(body.targetGroupId) : null;
  if (body.tariffId !== undefined) data.tariffId = body.tariffId ? String(body.tariffId) : null;

  if (Object.keys(data).length > 0) await prisma.lead.update({ where: { id }, data });

  // Автопереходы: факт уже случился — стадию двигаем сами, без второго клика.
  // Вердикт «ок» на верификации → договор; назначенная встреча у одобренного → встреча
  if (body.status === undefined) {
    const adminName = await adminNameOf(session);
    if (data.verified === "ok" && lead.status === "verification") {
      await moveLead(id, "contract", { adminName, note: "Верификация пройдена" });
    } else if (data.meetingAt && lead.status === "approved") {
      await moveLead(id, "meeting", { adminName, meetingAt: data.meetingAt as Date });
    }
  }

  if (body.status !== undefined && body.status !== lead.status) {
    const status = String(body.status);
    if (!LEAD_STAGES.includes(status as (typeof LEAD_STAGES)[number])) {
      return NextResponse.json({ error: `Неизвестная стадия: ${status}` }, { status: 400 });
    }
    const result = await moveLead(id, status, {
      adminName: await adminNameOf(session),
      reason: typeof body.rejectReason === "string" ? body.rejectReason : undefined,
      note: typeof body.stageNote === "string" ? body.stageNote : undefined,
      meetingAt: data.meetingAt as Date | null | undefined,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    const updated = await prisma.lead.findUnique({ where: { id }, include });
    // Панель показывает, дошло ли приглашение и продлилось ли членство
    return NextResponse.json({ ...updated, assignee: staffRef(updated?.assignee), invited: result.notified, inviteError: result.notifyError, paidUntil: result.paidUntil });
  }

  const updated = await prisma.lead.findUnique({ where: { id }, include });
  return NextResponse.json({ ...updated, assignee: staffRef(updated?.assignee) });
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("pipeline");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const lead = await prisma.lead.findUnique({ where: { id } });
  if (!lead) return NextResponse.json({ error: "Заявка не найдена" }, { status: 404 });

  await prisma.$transaction([
    prisma.task.deleteMany({ where: { leadId: id } }),
    prisma.stageLog.deleteMany({ where: { leadId: id } }),
    prisma.lead.delete({ where: { id } }),
  ]);
  return NextResponse.json({ ok: true });
}
