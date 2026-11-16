import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { getSession, denyUnlessSuperAdmin } from "@/lib/auth";
import { authorizeUrl, disconnectGoogle, seal, sheetStatus, SheetError } from "@/lib/catcher-sheet";

export const runtime = "nodejs";

const fail = (e: unknown) => NextResponse.json(
  { error: e instanceof SheetError ? e.message : "Не удалось выполнить действие" },
  { status: e instanceof SheetError ? e.status : 500 },
);

/** Состояние: подключён ли Google, где таблица, когда обновлялась */
export async function GET() {
  if (!(await getSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await sheetStatus());
}

/** Начать вход в Google. state — в зашифрованной куке на 10 минут, только для callback */
export async function POST() {
  const denied = await denyUnlessSuperAdmin("Подключение Google");
  if (denied) return denied;
  const session = (await getSession())!;
  try {
    const state = randomBytes(32).toString("base64url");
    const res = NextResponse.json({ url: authorizeUrl(state) });
    res.cookies.set("google_oauth_state", seal({ state, adminId: session.id, expiresAt: Date.now() + 600_000 }), {
      httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/google/callback", maxAge: 600,
    });
    return res;
  } catch (e) { return fail(e); }
}

/** Отключить Google: токен отзываем, таблица остаётся в Диске */
export async function DELETE() {
  const denied = await denyUnlessSuperAdmin("Отключение Google");
  if (denied) return denied;
  try { await disconnectGoogle(); return NextResponse.json(await sheetStatus()); }
  catch (e) { return fail(e); }
}
