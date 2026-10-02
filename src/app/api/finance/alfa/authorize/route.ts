import { randomBytes, createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { financeSession, financeResponseError } from "@/lib/finance/api";
import { alfaConfig } from "@/lib/finance/config";
import { encryptSecret } from "@/lib/finance/security";

export const runtime = "nodejs";
export async function POST() {
  try {
    const session = await financeSession(true), cfg = alfaConfig();
    const state = randomBytes(32).toString("base64url"), verifier = randomBytes(32).toString("base64url");
    const url = new URL(cfg.authorize);
    url.search = new URLSearchParams({ response_type: "code", client_id: cfg.clientId, redirect_uri: cfg.redirectUri,
      scope: cfg.scope, state, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" }).toString();
    const response = NextResponse.json({ url: url.toString() });
    response.cookies.set("finance_alfa_state", encryptSecret({ state, verifier, adminId: session.id, expiresAt: Date.now() + 600_000 }),
      { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/finance/alfa/callback", maxAge: 600 });
    return response;
  } catch (e) { return financeResponseError(e); }
}
