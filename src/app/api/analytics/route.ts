import { denyUnlessSection, denyUnlessAnalytics } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { buildAnalytics } from "@/lib/analytics";
import { periodFromParams } from "@/lib/analytics-period";

/**
 * Аналитика клуба за период: ?months=6 (последние N месяцев) или
 * ?from=2026-01-01&to=2026-03-31 — любые даты. Расчёт — в lib/analytics.
 */
export async function GET(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("analytics");
  if (sectionDenied) return sectionDenied;
  const denied = await denyUnlessAnalytics();
  if (denied) return denied;

  const period = periodFromParams(req.nextUrl.searchParams);
  if ("error" in period) return NextResponse.json({ error: period.error }, { status: 400 });
  return NextResponse.json(await buildAnalytics(period));
}
