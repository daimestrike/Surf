import { NextRequest, NextResponse } from "next/server";
import { financeSession, financeResponseError } from "@/lib/finance/api";
import { tochkaConfig } from "@/lib/finance/config";
import { FinanceError } from "@/lib/finance/domain";
import { decryptSecret, constantEqual } from "@/lib/finance/security";
import { exchangeTochkaCode } from "@/lib/finance/tochka";
import { audit, financeWrite } from "@/lib/finance/db";

export const runtime = "nodejs";
export async function GET(request: NextRequest) {
  let callbackUri: string;
  try { callbackUri = tochkaConfig().redirectUri; if (!callbackUri) throw new FinanceError("OAuth Точки не настроен", 503); }
  catch (e) { return financeResponseError(e); }
  let ok = false;
  try {
    const session = await financeSession(true);
    const cookie = request.cookies.get("finance_tochka_state")?.value;
    if (!cookie) throw new FinanceError("Срок авторизации истек", 400);
    const payload = decryptSecret<{ state: string; adminId: string; expiresAt: number }>(cookie);
    const state = request.nextUrl.searchParams.get("state") || "", code = request.nextUrl.searchParams.get("code");
    if (payload.adminId !== session.id || payload.expiresAt < Date.now() || !constantEqual(payload.state, state) || !code || request.nextUrl.searchParams.has("error")) throw new FinanceError("Авторизация Точки отклонена", 400);
    await exchangeTochkaCode(code);
    await financeWrite(tx => audit(tx, "tochka", "tochka_authorized", session.email, {}));
    ok = true;
  } catch { /* Never echo authorization codes or upstream errors into URLs/logs. */ }
  const target = new URL("/finance", callbackUri);
  target.searchParams.set("bank", ok ? "tochka-connected" : "tochka-error");
  const response = NextResponse.redirect(target);
  response.cookies.set("finance_tochka_state", "", { path: "/api/finance/tochka/callback", maxAge: 0 });
  return response;
}
