/**
 * AI-помощник для карточек резидентов в блоке «Люди».
 *
 * Карточка — витрина клуба для холодной аудитории: человек, который ещё ничего
 * о клубе не знает, за 5 секунд должен понять, кто здесь состоит и зачем ему
 * такие соседи. Помощник оценивает карточку глазами этого человека, указывает
 * слабые места и предлагает более сильные формулировки полей.
 *
 * AI ничего не сохраняет: менеджер видит предложения и сам решает, что принять.
 * Факты (имя, компания, цифры) модель не выдумывает — только переформулирует.
 */

import { askAI } from "./ai";

export const PERSON_FIELDS = ["field", "role", "scale", "competence", "useful"] as const;
export type PersonField = (typeof PERSON_FIELDS)[number];

export interface PersonDraft {
  name: string;
  field: string;
  role: string;
  scale: string;
  competence: string;
  useful: string;
}

export interface PersonAssist {
  /** 1–10, насколько карточка убедительна для человека вне клуба */
  score: number;
  /** Одна фраза: общее впечатление */
  verdict: string;
  /** Что мешает карточке работать — коротко, по пунктам */
  issues: string[];
  /** Предложенные формулировки. Только для полей, которые стоит изменить */
  suggestions: Partial<Record<PersonField, string>>;
}

export const FIELD_LABELS: Record<PersonField, string> = {
  field: "Сфера или компания",
  role: "Роль",
  scale: "Масштаб",
  competence: "Сильная компетенция",
  useful: "Чем полезен окружению",
};

const PROMPT = `Ты — редактор клуба предпринимателей. Оцениваешь карточку резидента, которую увидит человек, ещё не состоящий в клубе, и предлагаешь, как её усилить.

Правила:
- Карточка должна за 5 секунд ответить: кто это, какого масштаба, чем силён и чем может быть полезен мне.
- Формулировки короткие: каждое поле — одна строка до 60 символов, без точки в конце, без канцелярита и штампов («эффективный», «успешный», «профессионал своего дела»).
- «Сильная компетенция» — конкретный навык, а не должность. «Чем полезен» — конкретное действие для другого предпринимателя, начинается с глагола.
- Ничего не выдумывай: не добавляй цифры, компании, факты, которых нет в карточке. Если поле пустое и его нечем заполнить — не предлагай его, а укажи в issues, что стоит уточнить у резидента.
- Пустое поле «Масштаб» — не ошибка: резидент мог не разрешить его показывать. Не предлагай для него ничего, если оно пустое.
- Предлагай только те поля, где твой вариант действительно лучше. Уже хорошие поля пропускай.
- Пиши по-русски.

Верни СТРОГО JSON:
{
  "score": число 1-10,
  "verdict": "одна фраза, общее впечатление",
  "issues": ["до 4 коротких пунктов, что мешает"],
  "suggestions": { "field"?: "...", "role"?: "...", "scale"?: "...", "competence"?: "...", "useful"?: "..." }
}`;

function clampLine(s: unknown, max = 80): string {
  return String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

export async function assistPerson(draft: PersonDraft): Promise<PersonAssist> {
  const card = [
    `Имя: ${draft.name || "(пусто)"}`,
    ...PERSON_FIELDS.map(f => `${FIELD_LABELS[f]}: ${draft[f] || "(пусто)"}`),
  ].join("\n");

  const raw = await askAI(
    [{ role: "system", content: PROMPT }, { role: "user", content: `Карточка:\n${card}` }],
    true
  );

  let parsed: Record<string, unknown>;
  try { parsed = JSON.parse(raw); } catch { throw new Error("AI вернул не JSON"); }

  const score = Math.min(10, Math.max(1, Math.round(Number(parsed.score) || 0)));
  const issues = Array.isArray(parsed.issues) ? parsed.issues.map(i => clampLine(i, 160)).filter(Boolean).slice(0, 4) : [];
  const rawSugg = (parsed.suggestions && typeof parsed.suggestions === "object" ? parsed.suggestions : {}) as Record<string, unknown>;
  const suggestions: Partial<Record<PersonField, string>> = {};
  for (const f of PERSON_FIELDS) {
    const v = clampLine(rawSugg[f]);
    // Совпадает с тем, что уже написано — не предложение
    if (v && v !== draft[f].trim()) suggestions[f] = v;
  }

  return { score, verdict: clampLine(parsed.verdict, 200), issues, suggestions };
}

// ─── Блоки сценария ───────────────────────────────────────────────────────────

export interface ScreenDraft {
  kind: string;
  title: string;
  /** Telegram-HTML, как хранится в базе */
  text: string;
  buttonLabel: string;
  /** Соседние блоки — чтобы текст не повторял предыдущий и подводил к следующему */
  before: Array<{ title: string; kind: string; text: string }>;
  after: Array<{ title: string; kind: string }>;
}

export interface ScreenAssist {
  score: number;
  verdict: string;
  issues: string[];
  /** Предложенный текст блока в Telegram-HTML. Пусто — текущий хорош */
  text: string;
  /** Предложенная подпись кнопки «дальше». Пусто — оставить */
  buttonLabel: string;
}

const KIND_GOAL: Record<string, string> = {
  message: "рассказать одну мысль о клубе и мягко подвести к следующему шагу",
  role: "спросить, собственник человек или топ-менеджер — коротко, без давления, кнопки под текстом",
  city: "спросить город — коротко, кнопки под текстом",
  request: "спросить, какой у человека сейчас главный запрос — варианты под текстом",
  people: "представить резидентов: одна–две фразы, зачем смотреть на этих людей; сами карточки идут после текста",
  phone: "попросить номер телефона: объяснить, зачем он и что будет дальше, снять тревогу",
  done: "поблагодарить, сказать, кто и когда свяжется, и оставить хорошее впечатление",
};

const SCREEN_PROMPT = `Ты — редактор воронки знакомства с клубом предпринимателей в Telegram-боте. Человек попал в бота с рекламы или по рекомендации и проходит короткую цепочку экранов; в конце оставляет телефон. Ты оцениваешь один экран и предлагаешь, как его усилить.

Критерии:
- Один экран — одна мысль. Читается за 10 секунд с телефона: до 500 символов, абзацы по 1–3 строки.
- Разговорный русский, на «вы», без канцелярита, без штампов («уникальное сообщество», «единомышленники», «нетворкинг высшего уровня»), без восклицаний через слово и без нагромождения эмодзи.
- Конкретика вместо оценок: не «сильные предприниматели», а что именно они делают и чем это полезно читателю.
- Экран должен выполнять свою задачу (она указана) и логично вытекать из предыдущего, не повторяя его.
- Подпись кнопки — 1–3 слова, действие или согласие («Дальше», «Показать людей», «Хочу»), не «ОК».
- Ничего не выдумывай: не добавляй цифры, имена, обещания, которых нет в исходном тексте.
- Текст в формате Telegram-HTML: допустимы только теги <b>, <i>, <u>, <s>, <a href>, переносы строк как \\n. Никакого markdown.
- Предлагай текст только если он заметно лучше исходного; иначе верни пустую строку. То же с кнопкой.

Верни СТРОГО JSON:
{
  "score": число 1-10,
  "verdict": "одна фраза, общее впечатление",
  "issues": ["до 4 коротких пунктов"],
  "text": "предложенный текст или пустая строка",
  "buttonLabel": "предложенная подпись кнопки или пустая строка"
}`;

/** Грубое снятие HTML для показа соседей модели */
const plain = (html: string) => html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();

export async function assistScreen(draft: ScreenDraft): Promise<ScreenAssist> {
  const goal = KIND_GOAL[draft.kind] ?? KIND_GOAL.message;
  const ctx = [
    `Задача экрана: ${goal}.`,
    `Название в панели: ${draft.title || "(без названия)"}`,
    draft.before.length
      ? `Предыдущие экраны:\n${draft.before.map((s, i) => `${i + 1}. [${s.kind}] ${s.title}: ${plain(s.text).slice(0, 300) || "(без текста)"}`).join("\n")}`
      : "Это первый экран воронки.",
    draft.after.length
      ? `Дальше идут: ${draft.after.map(s => `[${s.kind}] ${s.title}`).join(" → ")}`
      : "Это последний экран.",
    `Подпись кнопки сейчас: ${draft.buttonLabel || "(нет кнопки или подпись по умолчанию)"}`,
    `Текст экрана (Telegram-HTML):\n${draft.text || "(пусто)"}`,
  ].join("\n\n");

  const raw = await askAI([{ role: "system", content: SCREEN_PROMPT }, { role: "user", content: ctx }], true);

  let parsed: Record<string, unknown>;
  try { parsed = JSON.parse(raw); } catch { throw new Error("AI вернул не JSON"); }

  const score = Math.min(10, Math.max(1, Math.round(Number(parsed.score) || 0)));
  const issues = Array.isArray(parsed.issues) ? parsed.issues.map(i => clampLine(i, 160)).filter(Boolean).slice(0, 4) : [];
  const text = String(parsed.text ?? "").trim().slice(0, 2000);
  const buttonLabel = clampLine(parsed.buttonLabel, 40);

  return {
    score,
    verdict: clampLine(parsed.verdict, 200),
    issues,
    text: text && text !== draft.text.trim() ? text : "",
    buttonLabel: buttonLabel && buttonLabel !== draft.buttonLabel.trim() ? buttonLabel : "",
  };
}
