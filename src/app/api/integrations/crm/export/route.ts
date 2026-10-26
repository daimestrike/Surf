import { NextResponse } from "next/server";
import { z } from "zod";
import { crmResponseError, crmSession } from "@/lib/crm/api";
import { exportLeadToCrm } from "@/lib/crm/service";
import { CRM_PROVIDERS } from "@/lib/crm/types";
import { readFinanceBody } from "@/lib/finance/api";
import { FinanceError } from "@/lib/finance/domain";

export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    const session = await crmSession(false);
    const body = z.object({ leadId: z.string().min(1), provider: z.enum(CRM_PROVIDERS) }).strict().safeParse(await readFinanceBody(request));
    if (!body.success) throw new FinanceError("Укажите заявку и CRM");
    const { link, created } = await exportLeadToCrm(body.data.leadId, body.data.provider, session.email);
    return NextResponse.json({ provider: link.provider, url: link.url, createdAt: link.createdAt, created }, { status: created ? 201 : 200 });
  } catch (e) { return crmResponseError(e); }
}
