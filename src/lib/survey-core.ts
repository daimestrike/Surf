/**
 * Опросы — то, что не зависит от базы: как выглядит вопрос в боте и как
 * считаются результаты. Модуль читают и бот, и панель, и тесты.
 */

export type QuestionKind = "single" | "multi" | "rating" | "text";
export const QUESTION_KINDS: Array<{ key: QuestionKind; label: string; hint: string }> = [
  { key: "single", label: "Один вариант", hint: "кнопки, выбрать одну" },
  { key: "multi", label: "Несколько вариантов", hint: "кнопки-галочки и «Готово»" },
  { key: "rating", label: "Оценка 1–5", hint: "пять кнопок" },
  { key: "text", label: "Свой ответ", hint: "пишет сообщением" },
];

export const AUDIENCES = [
  { key: "event", label: "Участники мероприятия" },
  { key: "all", label: "Все в клубе" },
  { key: "paying", label: "Платящие резиденты" },
  { key: "group", label: "Группа клуба" },
  { key: "selected", label: "Выбранные люди" },
] as const;
export type Audience = (typeof AUDIENCES)[number]["key"];

/** Статус опроса — подпись и цвет для списка и страницы опроса */
export const SURVEY_STATUS: Record<string, { label: string; tone: string }> = {
  draft: { label: "Черновик", tone: "bg-black/[0.05] text-[#6e6e73]" },
  sending: { label: "Отправляется", tone: "bg-blue-50 text-blue-700" },
  active: { label: "Идёт приём ответов", tone: "bg-emerald-50 text-emerald-700" },
  closed: { label: "Завершён", tone: "bg-black/[0.05] text-[#8e8e93]" },
};

export interface QuestionView {
  id?: string;
  text: string;
  kind: string;
  options: string[];
  allowOther: boolean;
  optional: boolean;
}

export interface InlineKeyboard {
  inline_keyboard: Array<Array<{ text: string; callback_data: string }>>;
}

export const RATING_LABELS = ["1", "2", "3", "4", "5"];

/** Варианты ответа из JSON-поля — без падения на мусоре */
export function parseOptions(raw: string | null | undefined): string[] {
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v.map(x => String(x ?? "").trim()).filter(Boolean).slice(0, 12) : [];
  } catch { return []; }
}

const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Подписи кнопок, которые нужны вопросу: у оценки — 1…5, у текста — никаких */
export function choicesOf(q: Pick<QuestionView, "kind" | "options">): string[] {
  if (q.kind === "rating") return RATING_LABELS;
  if (q.kind === "text") return [];
  return q.options;
}

/**
 * Вопрос как сообщение бота: текст и кнопки.
 *
 * callback_data — до 64 байт, поэтому коротко: sv — выбрать, svm — отметить
 * в нескольких, svd — «Готово», svo — «Другое», svs — пропустить. Дальше —
 * id ответа резидента (SurveyResponse), номер вопроса и номер варианта
 */
export function questionMessage(
  survey: { title: string; intro: string },
  q: QuestionView,
  index: number,
  total: number,
  responseId: string,
  opts: { first?: boolean; selected?: number[] } = {},
): { text: string; keyboard: InlineKeyboard } {
  const head = opts.first
    ? `📋 <b>${esc(survey.title)}</b>${survey.intro ? `\n${esc(survey.intro)}` : ""}\n\n`
    : "";
  const hint =
    q.kind === "text" ? "Напишите ответ сообщением 👇" :
    q.kind === "multi" ? "Можно выбрать несколько, затем нажмите «Готово»" :
    q.kind === "rating" ? "1 — плохо, 5 — отлично" : "";
  const text = `${head}<b>Вопрос ${index + 1} из ${total}</b>\n${esc(q.text)}${hint ? `\n\n<i>${hint}</i>` : ""}`;

  const rows: InlineKeyboard["inline_keyboard"] = [];
  const base = `${responseId}:${index}`;
  const choices = choicesOf(q);
  if (q.kind === "rating") {
    rows.push(choices.map((c, i) => ({ text: c, callback_data: `sv:${base}:${i}` })));
  } else if (q.kind === "multi") {
    const sel = new Set(opts.selected ?? []);
    choices.forEach((c, i) => rows.push([{ text: `${sel.has(i) ? "✅" : "⬜️"} ${c}`, callback_data: `svm:${base}:${i}` }]));
  } else if (q.kind === "single") {
    // Короткие варианты — по два в ряд, длинные — по одному, чтобы не обрезались
    const short = choices.length <= 6 && choices.every(c => c.length <= 14);
    for (let i = 0; i < choices.length; i += short ? 2 : 1) {
      rows.push(choices.slice(i, i + (short ? 2 : 1)).map((c, k) => ({ text: c, callback_data: `sv:${base}:${i + k}` })));
    }
  }
  if (q.allowOther && q.kind !== "text" && q.kind !== "rating") rows.push([{ text: "✍️ Другое — напишу сам", callback_data: `svo:${base}` }]);
  if (q.kind === "multi") rows.push([{ text: "Готово ✅", callback_data: `svd:${base}` }]);
  if (q.optional) rows.push([{ text: "Пропустить", callback_data: `svs:${base}` }]);
  return { text, keyboard: { inline_keyboard: rows } };
}

/** Что было выбрано — под вопросом вместо кнопок, чтобы в чате осталась история */
export function answeredText(questionText: string, index: number, total: number, answer: string): string {
  return `<b>Вопрос ${index + 1} из ${total}</b>\n${esc(questionText)}\n\n✅ <i>${esc(answer)}</i>`;
}

// ── Результаты ───────────────────────────────────────────────────────────────

export interface StatAnswer { questionId: string; value: string; optionIndex: number | null; createdAt: Date | string }
export interface StatResponse {
  id: string; status: string; who: string; userId: string | null;
  completedAt: Date | string | null; answers: StatAnswer[];
}

export interface QuestionStats {
  id: string; text: string; kind: string; answered: number;
  options: Array<{ label: string; count: number; pct: number }>;
  ratingAvg: number | null;
  /** Свои ответы: текст вопроса «свой ответ» и «Другое» */
  texts: Array<{ value: string; who: string; at: string; responseId: string }>;
}

export function surveyStats(questions: Array<QuestionView & { id: string }>, responses: StatResponse[]) {
  const sent = responses.length;
  const failed = responses.filter(r => r.status === "failed").length;
  const delivered = sent - failed;
  const started = responses.filter(r => r.answers.length > 0).length;
  const completed = responses.filter(r => r.status === "completed").length;

  const perQuestion: QuestionStats[] = questions.map(q => {
    const rows = responses.flatMap(r => r.answers.filter(a => a.questionId === q.id).map(a => ({ a, r })));
    const answeredBy = new Set(rows.map(x => x.r.id));
    const choices = choicesOf(q);
    const options = choices.map((label, i) => {
      const count = rows.filter(x => x.a.optionIndex === i).length;
      return { label, count, pct: answeredBy.size ? Math.round((count / answeredBy.size) * 100) : 0 };
    });
    const ratings = q.kind === "rating" ? rows.filter(x => x.a.optionIndex !== null).map(x => x.a.optionIndex! + 1) : [];
    return {
      id: q.id, text: q.text, kind: q.kind, answered: answeredBy.size, options,
      ratingAvg: ratings.length ? Math.round((ratings.reduce((s, v) => s + v, 0) / ratings.length) * 10) / 10 : null,
      texts: rows.filter(x => x.a.optionIndex === null && x.a.value.trim())
        .map(x => ({ value: x.a.value, who: x.r.who, at: new Date(x.a.createdAt).toISOString(), responseId: x.r.id })),
    };
  });

  return {
    sent, delivered, failed, started, completed,
    /** Доля прошедших до конца среди тех, кому опрос дошёл */
    completionRate: delivered ? Math.round((completed / delivered) * 100) : 0,
    responseRate: delivered ? Math.round((started / delivered) * 100) : 0,
    perQuestion,
  };
}
