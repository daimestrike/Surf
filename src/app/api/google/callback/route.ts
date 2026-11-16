import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { connectGoogle, googleConfig, sameState, syncCatcherSheet, unseal, SheetError } from "@/lib/catcher-sheet";

export const runtime = "nodejs";

/**
 * Возврат из Google. Проверяем state из куки и что вернулся тот же
 * супер-админ, сохраняем доступ, создаём таблицу и сразу выгружаем заявки.
 * Код авторизации и ответы Google в адрес и логи не попадают.
 */
export async function GET(req: NextRequest) {
  const base = googleConfig().redirectUri.replace(/\/api\/google\/callback$/, "") || req.nextUrl.origin;
  let result = "error";
  let reason = "";
  try {
    const session = await getSession();
    const cookie = req.cookies.get("google_oauth_state")?.value;
    if (!session || session.role !== "super_admin" || !cookie) throw new SheetError("Срок входа истёк — нажмите «Подключить Google» ещё раз");
    const saved = unseal<{ state: string; adminId: string; expiresAt: number }>(cookie);
    const state = req.nextUrl.searchParams.get("state") ?? "", code = req.nextUrl.searchParams.get("code");
    if (req.nextUrl.searchParams.has("error")) throw new SheetError("Вход в Google отменён");
    if (saved.adminId !== session.id || saved.expiresAt < Date.now() || !sameState(saved.state, state) || !code) {
      throw new SheetError("Вход в Google не прошёл проверку — попробуйте ещё раз");
    }
    await connectGoogle(code);
    result = "connected";
    await syncCatcherSheet({ createIfMissing: true });
    result = "ok";
  } catch (e) {
    reason = e instanceof SheetError ? e.message : "Не удалось подключить Google";
    if (!(e instanceof SheetError)) console.error("[google] callback:", (e as Error).message);
  }
  const target = new URL("/settings", base);
  target.searchParams.set("google", result);
  if (reason) target.searchParams.set("reason", reason.slice(0, 200));
  const res = NextResponse.redirect(target);
  res.cookies.set("google_oauth_state", "", { path: "/api/google/callback", maxAge: 0 });
  return res;
}
