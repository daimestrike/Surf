import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { loadColumns, leadColumn, userColumn } from "@/lib/pipeline";
import { membershipState, daysLeft } from "@/lib/membership";
import { staffSelect, staffRef, listStaff } from "@/lib/staff";

/**
 * Вся доска одним запросом: заявки, резиденты, группы, сотрудники, справочники.
 *
 * Оплаченные заявки не отдаём — у них уже есть карточка резидента, и человек
 * должен быть на доске один раз. Дубли и сотрудники клуба — не резиденты.
 */
export async function GET() {
  const sectionDenied = await denyUnlessSection("pipeline");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const [leads, users, groups, admins, reasons, openTasks] = await Promise.all([
    prisma.lead.findMany({
      where: { status: { not: "paid" } },
      orderBy: { updatedAt: "desc" },
      include: { tariff: { select: { id: true, title: true, price: true } }, assignee: { select: staffSelect }, targetGroup: { select: { id: true, name: true } } },
    }),
    prisma.user.findMany({
      // Заблокированный руками, но не «вышедший» — не действующий резидент: на доске ему не место
      where: { isDuplicate: false, isStaff: false, OR: [{ status: "active" }, { stage: "left" }] },
      orderBy: { updatedAt: "desc" },
      include: {
        tariff: { select: { id: true, title: true } },
        assignee: { select: staffSelect },
        memberships: { where: { to: null }, include: { group: { select: { id: true, name: true, kind: true } } }, orderBy: { from: "asc" } },
      },
    }),
    prisma.clubGroup.findMany({ where: { isActive: true }, orderBy: [{ order: "asc" }, { name: "asc" }], include: { curator: { select: staffSelect }, _count: { select: { memberships: { where: { to: null } } } } } }),
    listStaff(),
    prisma.reasonOption.findMany({ where: { isActive: true }, orderBy: [{ scope: "asc" }, { order: "asc" }] }),
    prisma.task.groupBy({ by: ["userId", "leadId"], where: { doneAt: null, forWhom: "manager" }, _count: { _all: true }, _min: { dueAt: true } }),
  ]);

  const tasksByUser = new Map<string, { open: number; nextDue: Date | null }>();
  const tasksByLead = new Map<string, { open: number; nextDue: Date | null }>();
  for (const t of openTasks) {
    const v = { open: t._count._all, nextDue: t._min.dueAt };
    if (t.userId) tasksByUser.set(t.userId, v);
    if (t.leadId) tasksByLead.set(t.leadId, v);
  }

  const now = new Date();
  return NextResponse.json({
    columns: await loadColumns(),
    // Ключ `admins` исторический: это сотрудники клуба, а не аккаунты панели
    groups: groups.map(g => ({ ...g, curator: staffRef(g.curator) })), admins, reasons,
    cards: [
      ...leads.map(l => ({
        kind: "lead" as const,
        id: l.id,
        column: leadColumn(l.status),
        stage: l.status,
        stageChangedAt: l.stageChangedAt ?? l.updatedAt,
        name: `${l.firstName} ${l.lastName ?? ""}`.trim(),
        username: l.username,
        phone: l.phone,
        tariff: l.tariff,
        assignee: staffRef(l.assignee),
        group: l.targetGroup,
        meetingAt: l.meetingAt,
        verified: l.verified,
        legalType: l.legalType,
        request: l.request,
        city: l.city,
        contractSentAt: l.contractSentAt,
        invoiceSentAt: l.invoiceSentAt,
        proofFile: l.proofFile,
        rejectReason: l.rejectReason,
        tasks: tasksByLead.get(l.id) ?? null,
        createdAt: l.createdAt,
      })),
      ...users.map(u => ({
        kind: "user" as const,
        id: u.id,
        column: userColumn(u),
        stage: u.stage,
        stageChangedAt: u.stageChangedAt ?? u.createdAt,
        name: `${u.firstName} ${u.lastName ?? ""}`.trim(),
        username: u.username,
        phone: u.phone,
        tariff: u.tariff,
        assignee: staffRef(u.assignee),
        group: u.memberships[0]?.group ?? null,
        groups: u.memberships.map(m => m.group),
        paidUntil: u.paidUntil,
        membership: membershipState(u.paidUntil, now),
        daysLeft: u.paidUntil ? daysLeft(u.paidUntil, now) : null,
        onboardingUntil: u.onboardingUntil,
        bizField: u.bizField,
        telegramId: u.telegramId,
        leftReason: u.leftReason,
        tasks: tasksByUser.get(u.id) ?? null,
        createdAt: u.createdAt,
      })),
    ],
  });
}
