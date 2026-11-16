import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { runAssistant, logLine, type AssistantEvent } from "@/lib/assistant/agent";
import { whoIs } from "@/lib/assistant/who";
import type { ChatTurn } from "@/lib/assistant/types";

/**
 * ИИ-ассистент панели — только для вошедших сотрудников.
 *
 * Ответ идёт построчно (NDJSON): сначала статусы — «разбираю запрос»,
 * «поиск „Петров“…», итог классификатора, — потом готовый ответ. Без этого
 * сотрудник смотрел бы на пустое окно по 5–10 секунд и не понимал, жив ли
 * ассистент. Изменений этот маршрут не делает: они выполняются отдельно,
 * по кнопке, через /api/assistant/execute
 */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const who = await whoIs(session);

  const b = await req.json().catch(() => ({}));
  const message = String(b.message ?? "").trim().slice(0, 4000);
  if (!message) return NextResponse.json({ error: "Пустое сообщение" }, { status: 400 });
  const history: ChatTurn[] = (Array.isArray(b.history) ? b.history : [])
    .filter((t: ChatTurn) => (t?.role === "user" || t?.role === "assistant") && typeof t.content === "string")
    .slice(-12)
    .map((t: ChatTurn) => ({ role: t.role, content: t.content.slice(0, 3000), memo: typeof t.memo === "string" ? t.memo.slice(0, 2000) : undefined }));
  const path = typeof b.path === "string" && b.path.startsWith("/") ? b.path.slice(0, 500) : "/dashboard";
  // Автопилот включён по умолчанию; выключается переключателем в окне
  const auto = b.auto !== false;

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: unknown) => { try { controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n")); } catch { /* клиент ушёл */ } };
      try {
        const result = await runAssistant({ who, message, history, path, auto, signal: req.signal, emit: (e: AssistantEvent) => send(e) });
        console.log(logLine(who, message, result));
        send({ type: "done", result });
      } catch (e) {
        if (!req.signal.aborted) {
          console.error("[assistant]", e);
          send({ type: "error", error: (e as Error).name === "AbortError" ? "ИИ отвечал слишком долго — попробуйте ещё раз" : "ИИ сейчас недоступен — попробуйте ещё раз" });
        }
      } finally {
        try { controller.close(); } catch { /* уже закрыт */ }
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
}

