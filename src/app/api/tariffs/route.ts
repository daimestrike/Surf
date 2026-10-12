import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession, denyUnlessSuperAdmin } from "@/lib/auth";

/**
 * На сколько месяцев тариф продлевает членство.
 * 0 — разовая покупка: срок членства она не двигает.
 */
function normalizeMonths(v: unknown): number {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(60, Math.round(n));
}

/** Тарифы — то, что бот продаж предлагает купить */
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const tariffs = await prisma.tariff.findMany({
    orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    include: { _count: { select: { leads: true } } },
  });
  return NextResponse.json(tariffs);
}

export async function POST(req: NextRequest) {
  // Тарифы меняет только супер-админ. Список читают все: тариф выбирают при
  // добавлении резидента и продлении членства
  const denied = await denyUnlessSuperAdmin("Изменение тарифов");
  if (denied) return denied;

  const body = await req.json().catch(() => ({}));
  const title = String(body.title ?? "").trim();
  if (!title) return NextResponse.json({ error: "У тарифа должно быть название" }, { status: 400 });

  const price = Number(body.price ?? 0);
  if (!Number.isFinite(price) || price < 0) {
    return NextResponse.json({ error: "Цена должна быть неотрицательным числом" }, { status: 400 });
  }

  const count = await prisma.tariff.count();
  const tariff = await prisma.tariff.create({
    data: {
      title,
      description: String(body.description ?? "").trim(),
      price: Math.round(price),
      period: String(body.period ?? "").trim(),
      months: normalizeMonths(body.months),
      paymentLink: String(body.paymentLink ?? "").trim() || null,
      paymentImage: String(body.paymentImage ?? "").trim() || null,
      paymentInfo: String(body.paymentInfo ?? "").trim(),
      isActive: body.isActive !== false,
      order: count,
    },
  });

  return NextResponse.json(tariff);
}
