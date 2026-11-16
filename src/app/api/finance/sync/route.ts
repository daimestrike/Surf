import { NextResponse } from "next/server";
import { z } from "zod";
import { financeSession, financeResponseError, readFinanceBody } from "@/lib/finance/api";
import { FinanceError, dateRange } from "@/lib/finance/domain";
import { syncFinance } from "@/lib/finance/sync";
import { FINANCE_PROVIDERS } from "@/lib/finance/config";

export const runtime = "nodejs";
export const maxDuration = 300;
export async function POST(request: Request) {
  try {
    await financeSession(true);
    const body = z.object({ provider: z.enum([...FINANCE_PROVIDERS, "all"]).default("all"), from: z.string().optional(), until: z.string().optional() }).strict().safeParse(await readFinanceBody(request));
    if (!body.success) throw new FinanceError("Проверьте параметры синхронизации");
    if (body.data.from || body.data.until) {
      if (!body.data.from || !body.data.until) throw new FinanceError("Укажите обе даты периода");
      dateRange(body.data.from, body.data.until);
    }
    const results = await syncFinance(body.data);
    return NextResponse.json({ results, ok: results.every(r => r.status !== "error") });
  } catch (e) { return financeResponseError(e); }
}
