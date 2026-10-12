import { NextResponse } from "next/server";
import { getSession } from "../auth";
import { FinanceError } from "./domain";
import { safeFinanceError } from "./sync";

/**
 * Счета и оплаты — только супер-админу: и смотреть, и менять. Раньше читать
 * мог любой вошедший, закрыты были лишь изменения. `write` оставлен, чтобы
 * не трогать вызовы, — проверка теперь одна на всё
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function financeSession(_write = false) {
  const session = await getSession();
  if (!session) throw new FinanceError("Войдите в систему", 401);
  if (session.role !== "super_admin") throw new FinanceError("Счета и оплаты доступны только супер-администратору", 403);
  return session;
}
export function financeResponseError(e: unknown) {
  return NextResponse.json({ error: safeFinanceError(e) }, { status: e instanceof FinanceError ? e.status : 500 });
}
export async function readFinanceBody(request: Request): Promise<unknown> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) throw new FinanceError("Требуется JSON-запрос", 415);
  const raw = await request.text();
  if (raw.length > 20_000) throw new FinanceError("Запрос слишком большой", 413);
  try { return JSON.parse(raw); } catch { throw new FinanceError("Некорректный JSON"); }
}
