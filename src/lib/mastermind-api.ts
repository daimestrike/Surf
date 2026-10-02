import { NextResponse } from "next/server";
import { getSession } from "./auth";
import { FinanceError } from "./finance/domain";

export async function mastermindSession(payments = false) {
  const session = await getSession();
  if (!session) throw new FinanceError("Войдите в систему", 401);
  if (payments && session.role !== "super_admin") throw new FinanceError("Учёт оплат доступен супер-администратору", 403);
  return session;
}

export function mastermindError(error: unknown) {
  if (error instanceof FinanceError) return NextResponse.json({ error: error.message }, { status: error.status });
  console.error("Mastermind request failed", error);
  return NextResponse.json({ error: "Не удалось сохранить данные мастермайнда. Попробуйте ещё раз." }, { status: 500 });
}
