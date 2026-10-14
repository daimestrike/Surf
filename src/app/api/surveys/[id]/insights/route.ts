import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { denyUnlessSuperAdmin } from "@/lib/auth";
import { askAI } from "@/lib/ai";
import { loadResults } from "@/lib/survey-results";

/**
 * Выводы ИИ по ответам: что понравилось, что нет, что повторяется в свободных
 * ответах и что стоит сделать. Имена в запрос не уходят — только ответы
 */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await denyUnlessSuperAdmin("Опросы");
  if (denied) return denied;
  const { id } = await params;
  const r = await loadResults(id);
  if (!r) return NextResponse.json({ error: "Опрос не найден" }, { status: 404 });
  if (!r.stats.started) return NextResponse.json({ error: "Пока никто не ответил — анализировать нечего" }, { status: 400 });

  const blocks = r.stats.perQuestion.map((q, i) => {
    const head = `${i + 1}. ${q.text} (ответили ${q.answered})`;
    const opts = q.options.length ? q.options.map(o => `   — ${o.label}: ${o.count} (${o.pct}%)`).join("\n") : "";
    const avg = q.ratingAvg !== null ? `   Средняя оценка: ${q.ratingAvg} из 5` : "";
    const texts = q.texts.slice(0, 60).map(t => `   • ${t.value.replace(/\s+/g, " ").slice(0, 400)}`).join("\n");
    return [head, opts, avg, texts && `   Свои ответы:\n${texts}`].filter(Boolean).join("\n");
  }).join("\n\n");

  const system = `Ты аналитик бизнес-клуба «Квантум». Тебе дают результаты опроса резидентов. Напиши выводы для руководителя клуба по-русски, коротко и по делу, обычным текстом без markdown-заголовков (можно «—» для списков).

Структура:
Главное — 2–3 предложения.
Что нравится — до 4 пунктов.
Что не так — до 4 пунктов, с цифрами где есть.
Повторяется в свободных ответах — темы и сколько раз примерно.
Что сделать — 2–4 конкретных шага.

Опирайся только на данные. Не выдумывай цифры. Если ответов мало (меньше 5) — так и скажи, выводы предварительные.`;
  const user = `ОПРОС: ${r.survey.title}${r.event ? `\nМЕРОПРИЯТИЕ: ${r.event.title}` : ""}\nОтправлено: ${r.stats.delivered}, ответили: ${r.stats.started}, прошли до конца: ${r.stats.completed}\n\n${blocks}`;

  try {
    const summary = (await askAI([{ role: "system", content: system }, { role: "user", content: user }])).trim();
    if (!summary) throw new Error("пустой ответ");
    await prisma.survey.update({ where: { id }, data: { aiSummary: summary.slice(0, 6000), aiSummaryAt: new Date() } });
    return NextResponse.json({ summary, at: new Date() });
  } catch (e) {
    console.error("[survey-insights]", (e as Error).message);
    return NextResponse.json({ error: "ИИ сейчас недоступен — попробуйте ещё раз" }, { status: 502 });
  }
}
