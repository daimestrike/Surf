import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { denyUnlessSuperAdmin } from "@/lib/auth";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  // Тарифы меняет только супер-админ
  const denied = await denyUnlessSuperAdmin("Изменение тарифов");
  if (denied) return denied;

  const { id } = await params;
  const current = await prisma.tariff.findUnique({ where: { id } });
  if (!current) return NextResponse.json({ error: "Тариф не найден" }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  const data: Record<string, string | number | boolean | null> = {};

  if (body.title !== undefined) {
    const title = String(body.title).trim();
    if (!title) return NextResponse.json({ error: "У тарифа должно быть название" }, { status: 400 });
    data.title = title;
  }
  if (body.price !== undefined) {
    const price = Number(body.price);
    if (!Number.isFinite(price) || price < 0) {
      return NextResponse.json({ error: "Цена должна быть неотрицательным числом" }, { status: 400 });
    }
    data.price = Math.round(price);
  }
  for (const key of ["description", "period", "paymentInfo"] as const) {
    if (body[key] !== undefined) data[key] = String(body[key]).trim();
  }
  for (const key of ["paymentLink", "paymentImage"] as const) {
    if (body[key] !== undefined) data[key] = String(body[key]).trim() || null;
  }
  if (body.months !== undefined) {
    const n = Number(body.months);
    if (!Number.isFinite(n) || n < 0 || n > 60) {
      return NextResponse.json({ error: "Срок членства — от 0 до 60 месяцев" }, { status: 400 });
    }
    data.months = Math.round(n);
  }
  if (typeof body.isActive === "boolean") data.isActive = body.isActive;
  if (body.order !== undefined && Number.isFinite(Number(body.order))) data.order = Number(body.order);

  const tariff = await prisma.tariff.update({ where: { id }, data });
  return NextResponse.json(tariff);
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  // Тарифы меняет только супер-админ
  const denied = await denyUnlessSuperAdmin("Изменение тарифов");
  if (denied) return denied;

  const { id } = await params;
  const tariff = await prisma.tariff.findUnique({
    where: { id },
    include: { _count: { select: { leads: true } } },
  });
  if (!tariff) return NextResponse.json({ error: "Тариф не найден" }, { status: 404 });

  const invoiceCount = await prisma.invoice.count({ where: { tariffId: id } });
  // Сохраняем тариф, чтобы ожидающие оплаты счета могли продлить членство.
  if (tariff._count.leads > 0 || invoiceCount > 0) {
    const hidden = await prisma.tariff.update({ where: { id }, data: { isActive: false } });
    return NextResponse.json({
      ...hidden,
      notice: `По тарифу есть заявки (${tariff._count.leads}) или счета (${invoiceCount}) — он скрыт от бота, но сохранён в истории.`,
    });
  }

  await prisma.tariff.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
