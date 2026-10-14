import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { denyUnlessSuperAdmin } from "@/lib/auth";
import { askAI } from "@/lib/ai";
import { QUESTION_KINDS } from "@/lib/survey-core";

/**
 * ИИ в конструкторе опроса.
 * mode=draft — по цели (и мероприятию) предлагает название, вступление и вопросы;
 * mode=options — варианты ответа на один вопрос
 */
export async function POST(req: NextRequest) {
  const denied = await denyUnlessSuperAdmin("Опросы");
  if (denied) return denied;
  const b = await req.json().catch(() => ({}));

  if (b.mode === "options") {
    const question = String(b.question ?? "").trim().slice(0, 300);
    if (!question) return NextResponse.json({ error: "Сначала впишите вопрос" }, { status: 400 });
    try {
      const raw = await askAI([
        { role: "system", content: "Ты помогаешь составить опрос для резидентов бизнес-клуба в Telegram. Предложи 3–6 вариантов ответа на вопрос: коротко (до 30 символов), без нумерации, взаимоисключающие, от лучшего к худшему, если это шкала. Верни СТРОГО JSON: {\"options\": [\"...\"]}" },
        { role: "user", content: question },
      ], true);
      const options = (JSON.parse(raw).options ?? []).map((o: unknown) => String(o).trim().slice(0, 60)).filter(Boolean).slice(0, 8);
      if (!options.length) throw new Error("пусто");
      return NextResponse.json({ options });
    } catch {
      return NextResponse.json({ error: "ИИ сейчас недоступен — попробуйте ещё раз" }, { status: 502 });
    }
  }

  const goal = String(b.goal ?? "").trim().slice(0, 600);
  const event = b.eventId ? await prisma.event.findUnique({ where: { id: String(b.eventId) }, select: { title: true, date: true, description: true, location: true } }) : null;
  if (!goal && !event) return NextResponse.json({ error: "Опишите, что хотите узнать, или выберите мероприятие" }, { status: 400 });
  const kinds = QUESTION_KINDS.map(k => `${k.key} — ${k.label}`).join("; ");
  const system = `Ты составляешь короткий опрос от бизнес-клуба «Квантум» для резидентов в Telegram-боте. Вопросы приходят по одному, отвечают кнопками или текстом.

Правила:
- 3–6 вопросов, на всё — не больше минуты-двух.
- Первым — самый важный вопрос, удобный для кнопок (оценка или выбор). Свободный ответ (text) — один, в конце, необязательный.
- Типы: ${kinds}. Для single и multi — 3–6 коротких вариантов (до 30 символов). Для rating и text варианты не нужны.
- Вопросы конкретные, на «вы», без канцелярита.
- Название — до 60 символов. Вступление — 1–2 предложения: зачем опрос и сколько займёт.

Верни СТРОГО JSON: {"title": "...", "intro": "...", "questions": [{"text": "...", "kind": "single|multi|rating|text", "options": ["..."], "optional": false, "allowOther": false}]}`;
  const user = [
    event ? `МЕРОПРИЯТИЕ: ${event.title}, ${event.date.toLocaleDateString("ru-RU", { day: "numeric", month: "long", timeZone: "Europe/Moscow" })}${event.location ? `, ${event.location}` : ""}${event.description ? `\nОписание: ${event.description.slice(0, 800)}` : ""}` : "",
    goal ? `ЧТО ХОТИМ УЗНАТЬ: ${goal}` : "ЧТО ХОТИМ УЗНАТЬ: обратная связь после мероприятия — понравилось ли, что улучшить, придут ли снова.",
  ].filter(Boolean).join("\n\n");
  try {
    const parsed = JSON.parse(await askAI([{ role: "system", content: system }, { role: "user", content: user }], true));
    const questions = (Array.isArray(parsed.questions) ? parsed.questions : []).slice(0, 8).map((q: Record<string, unknown>) => ({
      text: String(q.text ?? "").trim().slice(0, 500),
      kind: QUESTION_KINDS.some(k => k.key === q.kind) ? String(q.kind) : "single",
      options: Array.isArray(q.options) ? q.options.map(o => String(o).trim().slice(0, 60)).filter(Boolean).slice(0, 8) : [],
      optional: q.optional === true, allowOther: q.allowOther === true,
    })).filter((q: { text: string }) => q.text);
    if (!questions.length) throw new Error("нет вопросов");
    return NextResponse.json({ title: String(parsed.title ?? "").trim().slice(0, 120), intro: String(parsed.intro ?? "").trim().slice(0, 500), questions });
  } catch (e) {
    console.error("[survey-ai]", (e as Error).message);
    return NextResponse.json({ error: "ИИ сейчас недоступен — попробуйте ещё раз" }, { status: 502 });
  }
}
