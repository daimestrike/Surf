import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { financeSession, financeResponseError } from "@/lib/finance/api";
import { encryptSecret } from "@/lib/finance/security";
import { tochkaAuthorizeUrl } from "@/lib/finance/tochka";

export const runtime = "nodejs";
export async function POST() {
  try {
    const session = await financeSession(true);
    const state = randomBytes(32).toString("base64url");
    const response = NextResponse.json({ url: await tochkaAuthorizeUrl(state) });
    response.cookies.set("finance_tochka_state", encryptSecret({ state, adminId: session.id, expiresAt: Date.now() + 600_000 }),
      { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/finance/tochka/callback", maxAge: 600 });
    return response;
  } catch (e) { return financeResponseError(e); }
}
