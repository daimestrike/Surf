import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { adminNameOf } from "@/lib/admin-name";
import { parseUntilInput } from "@/lib/membership";

/**
 * Правка записи в истории членства.
 *
 * История — журнал, а не источник срока: `paidUntil` резидента живёт в его
 * карточке. Поэтому правка записи меняет только то, что менеджер мог ввести
 * неверно: сумму, тариф, примечание и дату операции. Срок членства по-прежнему
 * меняется кнопками «Продлить» и «Задать дату» — иначе одна правка задним
 * числом тихо переписывала бы текущее состояние.
 *
 * Исключение — последняя запись: если это она задала текущий срок, вместе с её
 * датой «до» двигается и `paidUntil`. Так исправляется самая частая ошибка —
 * промахнулись месяцем при продлении.
 */
async function load(userId: string, logId: string) {
  const log = await prisma.membershipLog.findUnique({ where: { id: logId } });
  if (!log || log.userId !== userId) return null;
  return log;
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string; logId: string }> }) {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, logId } = await params;
  const log = await load(id, logId);
  if (!log) return NextResponse.json({ error: "Запись не найдена" }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  const data: { amount?: number; tariffId?: string | null; note?: string; until?: Date | null; createdAt?: Date } = {};

  if (body.amount !== undefined) {
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount < 0) return NextResponse.json({ error: "Сумма не может быть отрицательной" }, { status: 400 });
    data.amount = Math.round(amount);
  }

  if (body.tariffId !== undefined) {
    const tariffId = String(body.tariffId ?? "").trim() || null;
    if (tariffId && !await prisma.tariff.findUnique({ where: { id: tariffId }, select: { id: true } })) {
      return NextResponse.json({ error: "Тариф не найден" }, { status: 400 });
    }
    data.tariffId = tariffId;
  }

  if (body.note !== undefined) data.note = String(body.note).trim();

  if (body.createdAt !== undefined) {
    const when = new Date(String(body.createdAt));
    if (Number.isNaN(when.getTime())) return NextResponse.json({ error: "Дата операции указана неверно" }, { status: 400 });
    data.createdAt = when;
  }

  // Правка срока «до» — только у последней записи, и тогда вместе с карточкой
  let syncUser = false;
  if (body.until !== undefined) {
    const raw = String(body.until ?? "").trim();
    const until = raw ? parseUntilInput(raw) : null;
    if (raw && !until) return NextResponse.json({ error: "Дата должна быть в формате ГГГГ-ММ-ДД" }, { status: 400 });
    const latest = await prisma.membershipLog.findFirst({ where: { userId: id }, orderBy: { createdAt: "desc" }, select: { id: true } });
    if (latest?.id !== logId) {
      return NextResponse.json({ error: "Срок можно поправить только у последней операции — остальные записи это история" }, { status: 400 });
    }
    data.until = until;
    syncUser = true;
  }

  if (Object.keys(data).length === 0) return NextResponse.json({ error: "Нечего менять" }, { status: 400 });

  const updated = await prisma.membershipLog.update({
    where: { id: logId },
    data: { ...data, note: data.note ?? log.note, adminName: log.adminName || await adminNameOf(session) },
    include: { tariff: { select: { title: true } } },
  });
  if (syncUser) await prisma.user.update({ where: { id }, data: { paidUntil: data.until ?? null } });

  return NextResponse.json(updated);
}

/**
 * Удаление записи. Если это последняя операция, срок резидента откатывается к
 * тому, что было до неё (`from`): иначе в карточке остался бы срок, которому
 * в истории уже ничего не соответствует.
 */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string; logId: string }> }) {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, logId } = await params;
  const log = await load(id, logId);
  if (!log) return NextResponse.json({ error: "Запись не найдена" }, { status: 404 });

  const latest = await prisma.membershipLog.findFirst({ where: { userId: id }, orderBy: { createdAt: "desc" }, select: { id: true } });
  await prisma.membershipLog.delete({ where: { id: logId } });
  if (latest?.id === logId) await prisma.user.update({ where: { id }, data: { paidUntil: log.from } });

  return NextResponse.json({ ok: true, rolledBack: latest?.id === logId });
}
