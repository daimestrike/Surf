import { denyUnlessSection, denyUnlessAnalytics, denyUnlessSuperAdmin } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { buildRevenue, monthKey, SOURCE_LABELS, type RevenueSource } from "@/lib/revenue";
import { periodFromParams } from "@/lib/analytics-period";


/**
 * GET ?months=6 или ?from=&to= — лента поступлений за период, разбивка по месяцам и
 * источникам, дебиторка. Всё считается из исходных записей: поправили
 * запись — поправилась и аналитика, отдельных «отчётных» цифр нет.
 */
export async function GET(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("analytics");
  if (sectionDenied) return sectionDenied;
  const denied = await denyUnlessAnalytics();
  if (denied) return denied;

  // ?months=6 или ?from=…&to=… — тот же период, что и у остальной аналитики
  const period = periodFromParams(req.nextUrl.searchParams);
  if ("error" in period) return NextResponse.json({ error: period.error }, { status: 400 });
  const { months, since: from, until } = period;
  // Не дальше сегодняшнего дня: оплаты за будущие мероприятия ещё не выручка —
  // так же считает общая аналитика, и итоги вкладок совпадают
  const to = until > new Date() ? new Date(Date.now() + 1) : until;

  const { entries, receivables } = await buildRevenue(from, to);
  const sources = Object.keys(SOURCE_LABELS) as RevenueSource[];

  const byMonth = months.map(key => {
    const row: Record<string, number | string> = { key };
    for (const s of sources) row[s] = 0;
    return row;
  });
  const idx = new Map(months.map((k, i) => [k, i]));
  for (const e of entries) {
    const i = idx.get(monthKey(new Date(e.date)));
    if (i !== undefined) byMonth[i][e.source] = (byMonth[i][e.source] as number) + e.amount;
  }

  const totals = Object.fromEntries(sources.map(s => [s, entries.filter(e => e.source === s).reduce((sum, e) => sum + e.amount, 0)]));

  return NextResponse.json({
    months, from, to, entries, byMonth, totals,
    total: entries.reduce((s, e) => s + e.amount, 0),
    receivables,
  });
}

/**
 * PATCH {kind: "registration" | "guest", id, amount} — сколько участник
 * фактически заплатил за мероприятие. amount: null — вернуть цену события.
 * Членство правится своим маршрутом, а журналы мастермайндов и счетов — в
 * своих разделах: там правка задним числом ломала бы сверку с банком.
 */
export async function PATCH(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("analytics");
  if (sectionDenied) return sectionDenied;
  // Смотреть выручку может тот, кому открыта аналитика; менять суммы — только супер-админ
  const denied = await denyUnlessSuperAdmin("Правка выручки");
  if (denied) return denied;

  const body = await req.json().catch(() => ({}));
  const id = String(body.id ?? "");
  const raw = body.amount;
  let amount: number | null = null;
  if (raw !== null && raw !== undefined && raw !== "") {
    amount = Math.round(Number(raw));
    if (!Number.isFinite(amount) || amount < 0) return NextResponse.json({ error: "Сумма не может быть отрицательной" }, { status: 400 });
    if (amount > 10_000_000) return NextResponse.json({ error: "Сумма подозрительно большая — проверьте лишние нули" }, { status: 400 });
  }

  if (body.kind === "registration") {
    const reg = await prisma.eventRegistration.findUnique({ where: { id }, select: { id: true } });
    if (!reg) return NextResponse.json({ error: "Запись не найдена" }, { status: 404 });
    await prisma.eventRegistration.update({ where: { id }, data: { paidAmount: amount } });
    return NextResponse.json({ ok: true });
  }
  if (body.kind === "guest") {
    const guest = await prisma.eventGuest.findUnique({ where: { id }, select: { id: true } });
    if (!guest) return NextResponse.json({ error: "Гость не найден" }, { status: 404 });
    await prisma.eventGuest.update({ where: { id }, data: { paidAmount: amount } });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "Эту запись правят в её разделе" }, { status: 400 });
}
