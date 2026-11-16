import { NextResponse } from "next/server";

/**
 * Ответы мобильного API в одном виде: данные как есть, ошибка — всегда
 * `{ error: { code, message } }`. Приложение ветвится по коду, а сообщение
 * показывает человеку как есть, поэтому оно по-русски и без техники.
 */

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export function ok<T>(data: T, status = 200) {
  return NextResponse.json(data, { status });
}

export function fail(status: number, code: string, message: string) {
  return NextResponse.json({ error: { code, message } }, { status });
}

/** Обёртка обработчика: ApiError превращается в ответ, остальное — в 500 с записью в лог */
export function handle<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (e) {
      if (e instanceof ApiError) return fail(e.status, e.code, e.message);
      console.error("[mobile] необработанная ошибка:", e);
      return fail(500, "internal", "Что-то пошло не так. Попробуйте ещё раз чуть позже.");
    }
  };
}

/** Тело запроса как JSON-объект; мусор — понятная 400, а не падение */
export async function readJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch {
    // ниже — общий ответ
  }
  throw new ApiError(400, "bad_request", "Не удалось прочитать запрос.");
}

export function str(v: unknown, max = 4000): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}
