import { NextResponse } from "next/server";
import { crmResponseError, crmSession } from "@/lib/crm/api";
import { crmStatus } from "@/lib/crm/service";

export const runtime = "nodejs";
export async function GET() {
  try {
    await crmSession(true);
    return NextResponse.json({ crms: await crmStatus() }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) { return crmResponseError(e); }
}
