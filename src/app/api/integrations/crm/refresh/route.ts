import { NextResponse } from "next/server";
import { z } from "zod";
import { crmResponseError, crmSession } from "@/lib/crm/api";
import { refreshCrmSummary } from "@/lib/crm/service";
import { CRM_PROVIDERS } from "@/lib/crm/types";
import { readFinanceBody } from "@/lib/finance/api";
import { FinanceError } from "@/lib/finance/domain";

export const runtime = "nodejs";
export const maxDuration = 120;
export async function POST(request: Request) {
  try {
    await crmSession(true);
    const body = z.object({ provider: z.enum(CRM_PROVIDERS) }).strict().safeParse(await readFinanceBody(request));
    if (!body.success) throw new FinanceError("Укажите CRM");
    return NextResponse.json({ summary: await refreshCrmSummary(body.data.provider) });
  } catch (e) { return crmResponseError(e); }
}
