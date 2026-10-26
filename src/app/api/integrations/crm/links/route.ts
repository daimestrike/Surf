import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { crmResponseError, crmSession } from "@/lib/crm/api";
import { configuredCrms } from "@/lib/crm/service";
import { FinanceError } from "@/lib/finance/domain";

/** Какие CRM подключены и куда эта заявка уже передана — для кнопок в карточке */
export async function GET(request: NextRequest) {
  try {
    await crmSession(false);
    const leadId = request.nextUrl.searchParams.get("leadId");
    if (!leadId) throw new FinanceError("Укажите заявку");
    const links = await prisma.crmLink.findMany({ where: { leadId }, select: { provider: true, url: true, createdAt: true } });
    return NextResponse.json({ crms: configuredCrms(), links }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) { return crmResponseError(e); }
}
