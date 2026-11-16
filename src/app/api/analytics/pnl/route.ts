import { NextRequest, NextResponse } from "next/server";
import { denyUnlessSuperAdmin } from "@/lib/auth";
import { periodFromParams } from "@/lib/analytics-period";
import { buildPnl } from "@/lib/pnl";

/** Финансы за период: выручка, расходы, прибыль, обязательства. Только супер-админ — в расходах зарплаты */
export async function GET(req: NextRequest) {
  const denied = await denyUnlessSuperAdmin("Финансы клуба");
  if (denied) return denied;
  const period = periodFromParams(req.nextUrl.searchParams);
  if ("error" in period) return NextResponse.json({ error: period.error }, { status: 400 });
  return NextResponse.json(await buildPnl(period));
}
