import { NextRequest, NextResponse } from "next/server";
import { denyUnlessAnalytics } from "@/lib/auth";
import { parsePeriod } from "@/lib/attendance-report";
import { attendanceWithChange } from "@/lib/attendance-data";

/** Посещаемость мероприятий за период: ?from=2026-11-01&to=2026-11-30 (дни по Москве) */
export async function GET(req: NextRequest) {
  const denied = await denyUnlessAnalytics();
  if (denied) return denied;

  const q = req.nextUrl.searchParams;
  const period = parsePeriod(q.get("from"), q.get("to"));
  if ("error" in period) return NextResponse.json({ error: period.error }, { status: 400 });
  return NextResponse.json(await attendanceWithChange(period));
}
