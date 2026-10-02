import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { extendedUntil, parseUntilInput } from "@/lib/membership";

/** Имя администратора для записи в историю: он может уволиться, а история остаётся */
async function adminName(id: string): Promise<string> {
  const admin = await prisma.admin.findUnique({ where: { id }, select: { name: true } });
  return admin?.name ?? "";
}

/**
 * Продление членства на N месяцев.
 *
 * Считаем от конца текущего периода, если он ещё не наступил: оплаченные дни
 * при досрочном продлении не должны сгорать. Просроченное — от сегодня.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) return NextResponse.json({ error: "Резидент не найден" }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  const count = Number(body.months);
  if (!Number.isInteger(count) || count < 1 || count > 60) {
    return NextResponse.json({ error: "Продлить можно на срок от 1 до 60 месяцев" }, { status: 400 });
  }

  let tariffId: string | null = null;
  if (body.tariffId) {
    const tariff = await prisma.tariff.findUnique({ where: { id: String(body.tariffId) } });
    if (!tariff) return NextResponse.json({ error: "Тариф не найден" }, { status: 400 });
    tariffId = tariff.id;
  }

  const amount = Number.isFinite(Number(body.amount)) ? Math.max(0, Math.round(Number(body.amount))) : 0;
  const until = extendedUntil(user.paidUntil, count);

  const updated = await prisma.user.update({
    where: { id },
    data: { paidUntil: until, ...(tariffId ? { tariffId } : {}) },
    include: { tariff: true },
  });

  await prisma.membershipLog.create({
    data: {
      userId: id,
      from: user.paidUntil,
      until,
      months: count,
      amount,
      tariffId,
      source: "manual",
      adminName: await adminName(session.id),
      note: String(body.note ?? "").trim(),
    },
  });

  return NextResponse.json(updated);
}

/**
 * Точная дата вместо продления: перенос по договорённости или исправление
 * ошибки. Пустая дата снимает членство.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) return NextResponse.json({ error: "Резидент не найден" }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  const raw = String(body.paidUntil ?? "").trim();
  const until = raw ? parseUntilInput(raw) : null;
  if (raw && !until) {
    return NextResponse.json({ error: "Дата должна быть в формате ГГГГ-ММ-ДД" }, { status: 400 });
  }

  // Тариф разрешаем и очищать: человек мог перейти на индивидуальные условия
  const data: { paidUntil: Date | null; tariffId?: string | null } = { paidUntil: until };
  if (body.tariffId !== undefined) data.tariffId = String(body.tariffId).trim() || null;

  const updated = await prisma.user.update({ where: { id }, data, include: { tariff: true } });

  await prisma.membershipLog.create({
    data: {
      userId: id,
      from: user.paidUntil,
      until,
      months: 0,
      tariffId: data.tariffId ?? user.tariffId,
      source: "manual",
      adminName: await adminName(session.id),
      note: String(body.note ?? "").trim() || (until ? "дата задана вручную" : "членство снято"),
    },
  });

  return NextResponse.json(updated);
}
