import { NextRequest, NextResponse } from "next/server";
import { denyUnlessSection } from "@/lib/auth";
import { loadEventAnalytics } from "@/lib/analytics/events";

export async function GET(req: NextRequest) {
  const denied = await denyUnlessSection("events");
  if (denied) return denied;
  const months = Math.min(24, Math.max(1, Math.floor(Number(req.nextUrl.searchParams.get("months"))) || 6));
  return NextResponse.json(await loadEventAnalytics(months), { headers: { "Cache-Control": "no-store" } });
}
