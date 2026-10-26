import { NextResponse } from "next/server";
import { getSession } from "../auth";
import { FinanceError } from "../finance/domain";
import { safeCrmError } from "./service";

/**
 * Сводка CRM (деньги в сделках) и настройки — супер-админу. Передать заявку
 * в CRM может любой сотрудник, который ведет воронку.
 */
export async function crmSession(superAdmin: boolean) {
  const session = await getSession();
  if (!session) throw new FinanceError("Войдите в систему", 401);
  if (superAdmin && session.role !== "super_admin") throw new FinanceError("Интеграции с CRM настраивает супер-администратор", 403);
  return session;
}

export function crmResponseError(e: unknown) {
  return NextResponse.json({ error: safeCrmError(e) }, { status: e instanceof FinanceError ? e.status : 500 });
}
