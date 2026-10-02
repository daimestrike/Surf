import { NextResponse } from "next/server";
import { financeSession, financeResponseError, readFinanceBody } from "@/lib/finance/api";
import { createInvoice } from "@/lib/finance/service";

export async function POST(request: Request) {
  try {
    const session = await financeSession(true);
    const invoice = await createInvoice(await readFinanceBody(request), session.email);
    return NextResponse.json(invoice, { status: 201 });
  } catch (e) { return financeResponseError(e); }
}
