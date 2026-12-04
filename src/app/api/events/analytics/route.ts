import { NextRequest, NextResponse } from "next/server";
import { denyUnlessSection } from "@/lib/auth";
import { loadEventAnalytics } from "@/lib/analytics/events";
import { periodFromParams } from "@/lib/analytics-period";

/** ?months=6 — последние N месяцев, ?from=2026-01-01&to=2026-03-31 — свои даты */
export async function GET(req: NextRequest) {
  const denied = await denyUnlessSection("events");
  if (denied) return denied;
  const period = periodFromParams(req.nextUrl.searchParams);
  if ("error" in period) return NextResponse.json({ error: period.error }, { status: 400 });
  return NextResponse.json(await loadEventAnalytics(period), { headers: { "Cache-Control": "no-store" } });
}
