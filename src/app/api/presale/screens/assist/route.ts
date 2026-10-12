import { NextRequest, NextResponse } from "next/server";
import { denyUnlessSuperAdmin } from "@/lib/auth";
import { loadScreens } from "@/lib/presale-content";
import { assistScreen } from "@/lib/presale-assist";
import { sanitizeTelegramHtml } from "@/lib/tg-html";

/**
 * Оценка и улучшение текста блока воронки. Соседние блоки берём из базы —
 * модель должна видеть, откуда человек пришёл и куда пойдёт. Ничего не сохраняет.
 */
export async function POST(req: NextRequest) {
  // Сценарий бота продаж — только супер-админу
  const denied = await denyUnlessSuperAdmin("Сценарий бота");
  if (denied) return denied;

  const body = await req.json().catch(() => ({}));
  const botId = String(body.botId ?? "").trim();
  const screenId = String(body.screenId ?? "").trim();
  if (!botId || !screenId) return NextResponse.json({ error: "Не указан бот или блок" }, { status: 400 });

  const screens = await loadScreens(botId, false);
  const idx = screens.findIndex(s => s.id === screenId);
  if (idx < 0) return NextResponse.json({ error: "Блок не найден" }, { status: 404 });
  const current = screens[idx];
  const active = screens.filter(s => s.isActive || s.id === screenId);
  const pos = active.findIndex(s => s.id === screenId);

  try {
    const result = await assistScreen({
      kind: current.kind,
      title: String(body.title ?? current.title),
      // Черновик из формы — менеджер мог править и ещё не сохранить
      text: String(body.text ?? current.text),
      buttonLabel: String(body.buttonLabel ?? current.buttonLabel),
      before: active.slice(Math.max(0, pos - 2), pos).map(s => ({ title: s.title, kind: s.kind, text: s.text })),
      after: active.slice(pos + 1, pos + 3).map(s => ({ title: s.title, kind: s.kind })),
    });
    // Модель могла вставить недопустимый тег — чистим тем же фильтром, что и при сохранении
    if (result.text) result.text = sanitizeTelegramHtml(result.text);
    return NextResponse.json(result);
  } catch (e) {
    console.error("[presale-assist]", (e as Error).message);
    return NextResponse.json({ error: "AI сейчас недоступен — попробуйте ещё раз" }, { status: 502 });
  }
}
