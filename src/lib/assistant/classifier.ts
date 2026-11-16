/**
 * Первая ступень ассистента — классификатор.
 *
 * До того как звать большую модель, понимаем, чего хотят: открыть раздел,
 * узнать, создать, изменить. И про какой раздел речь. Отсюда две выгоды:
 * простое «открой задачи» исполняется сразу, без долгого ответа ИИ, а в
 * сложном случае модель получает только инструменты нужных разделов — меньше
 * путается и отвечает быстрее.
 *
 * Классификатор — Timeweb SystemOne (jev-1.13.0): вопросы типа choice отдают
 * выбранный класс с вероятностями всех классов, noul — вероятность «да».
 * Если он недоступен, работаем по ключевым словам: ассистент не должен падать
 * из-за одной внешней службы.
 */

import { PAGES } from "./pages";

const ENDPOINT = "https://api.timeweb.ai/v1/systemone";
const MODEL = "jev-1.13.0";

export const INTENTS = {
  navigate: "Просит открыть раздел, страницу или карточку: «открой», «перейди», «покажи раздел», «где у нас»",
  lookup: "Хочет узнать данные: найти человека, посмотреть список, кто, сколько, когда, какой статус, что горит",
  create: "Просит создать или добавить: задачу, мероприятие, резидента, гостя, статью, рассылку, записать на мероприятие",
  update: "Просит изменить существующее: перенести срок, перевести по воронке, закрыть задачу, поправить данные, ответить в диалоге",
  delete: "Просит удалить, стереть, убрать навсегда",
  help: "Спрашивает, как пользоваться панелью или как что-то сделать самому",
  chat: "Приветствие, благодарность, согласие или короткая реплика без новой задачи",
  offtopic: "Не про работу клуба и не про панель: погода, политика, личное, программирование, посторонние тексты",
} as const;

export type Intent = keyof typeof INTENTS;

/** Разделы для классификатора: из общей карты плюс «вне разделов» */
const SECTION_CRITERIA: Record<string, string> = {
  ...Object.fromEntries(PAGES.map(p => [p.key, `${p.label}: ${p.about}`])),
  none: "Не про конкретный раздел панели",
};

export interface Classification {
  intent: Intent;
  intentConfidence: number;
  /** Разделы по убыванию вероятности, без «none» */
  sections: Array<{ key: string; p: number }>;
  /** Упомянут конкретный человек, мероприятие или задача по имени */
  mentionsEntity: number;
  /** Несколько поручений в одном сообщении */
  multiStep: number;
  /** «его», «это», «тут» — отсылка к открытому или сказанному раньше */
  refersContext: number;
  source: "model" | "rules";
  ms: number;
}

interface ChoiceAnswer { choice: string; confidence: number; probabilities: Record<string, number> }

export async function classify(message: string, previousReply = "", signal?: AbortSignal): Promise<Classification> {
  const started = Date.now();
  const key = process.env.TIMEWEB_AI_API_KEY;
  if (key) {
    try {
      const state = (previousReply ? `Предыдущая реплика ассистента: ${previousReply.slice(0, 400)}\n\n` : "") +
        `Сообщение сотрудника панели бизнес-клуба: ${message.slice(0, 1500)}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      signal?.addEventListener("abort", () => controller.abort());
      const res = await fetch(ENDPOINT, {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: MODEL,
          state,
          questions: {
            intent: { type: "choice", instructions: "Чего хочет сотрудник от ассистента панели?", criteria: INTENTS },
            section: { type: "choice", instructions: "К какому разделу панели относится сообщение?", criteria: SECTION_CRITERIA },
            mentions_entity: { type: "noul", instructions: "Называет ли сам сотрудник в своём сообщении конкретного человека, мероприятие или задачу по имени или названию? Реплику ассистента не учитывай. Название раздела панели («мероприятия», «задачи», «воронка») — не конкретная запись." },
            multi_step: { type: "noul", instructions: "Есть ли в сообщении несколько разных поручений сразу?" },
            refers_context: { type: "noul", instructions: "Ссылается ли сообщение на то, что обсуждалось раньше или открыто сейчас: «его», «её», «это», «тут», «туда», «да», «давай»?" },
          },
        }),
      }).finally(() => clearTimeout(timer));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const a = data.answers ?? {};
      const intent = a.intent as ChoiceAnswer;
      const section = a.section as ChoiceAnswer;
      if (!intent?.choice || !(intent.choice in INTENTS)) throw new Error("нет intent");
      return {
        intent: intent.choice as Intent,
        intentConfidence: num(intent.confidence),
        sections: Object.entries(section?.probabilities ?? {})
          .filter(([k]) => k !== "none")
          .map(([k, p]) => ({ key: k, p: num(p) }))
          .sort((x, y) => y.p - x.p),
        mentionsEntity: num(a.mentions_entity?.noul),
        multiStep: num(a.multi_step?.noul),
        refersContext: num(a.refers_context?.noul),
        source: "model",
        ms: Date.now() - started,
      };
    } catch (e) {
      if (signal?.aborted) throw e;
      console.error("[assistant] классификатор недоступен:", (e as Error).message);
    }
  }
  return { ...classifyByRules(message), ms: Date.now() - started };
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

// ── Запасной путь: ключевые слова ──────────────────────────────────────────────

const INTENT_RULES: Array<[Intent, RegExp]> = [
  ["delete", /удал|стер(еть|и)|снес/i],
  ["navigate", /^(открой|откр|перейди|покажи раздел|зайди|где у нас)/i],
  ["create", /созда|добав|заведи|запиши|поставь задач|напомни|сделай рассылк|новое мероприят|новую задач/i],
  ["update", /перенес|перевед|измени|поправ|закрой задач|отметь|обнови|ответь|передай|продли/i],
  ["help", /как (мне |сделать|добавить|создать|работает)|что умеешь|помоги разобраться|где найти/i],
  ["chat", /^(привет|здравств|спасибо|ок|окей|да|нет|давай|супер|отлично)[\s!.,]*$/i],
  ["lookup", /кто|сколько|когда|найди|покажи|список|какие|что (горит|сегодня)|статус/i],
];

const SECTION_RULES: Array<[string, RegExp]> = [
  ["tasks", /задач|поручен|напомни|дедлайн/i],
  ["events", /мероприят|завтрак|воркшоп|встреч[аеу] клуба|бз\b|гост/i],
  ["pipeline", /воронк|заявк|лид|стади|одобр|отказ|верификац|договор/i],
  ["users", /резидент|карточк|анкет|телефон|членств|оплачено до/i],
  ["broadcasts", /рассылк/i],
  ["dialogs", /диалог|переписк|ответь|написал/i],
  ["knowledge", /стать|баз[аеу] знаний/i],
  ["coffee", /кофе|нетворк|знакомств|пар[уы]/i],
  ["dashboard", /сегодня|горит|входящ/i],
  ["analytics", /аналитик|выручк|отток|конверси/i],
  ["mastermind", /мастермайнд|мм\b/i],
  ["club_groups", /групп/i],
  ["surveys", /опрос/i],
  ["media", /фото|альбом|медиатек/i],
];

function classifyByRules(message: string): Omit<Classification, "ms"> {
  const text = message.trim();
  const intent = INTENT_RULES.find(([, re]) => re.test(text))?.[0] ?? "lookup";
  const hits = SECTION_RULES.filter(([, re]) => re.test(text)).map(([key]) => key);
  return {
    intent,
    intentConfidence: 0.5,
    sections: hits.map((key, i) => ({ key, p: i === 0 ? 0.6 : 0.3 })),
    // По словам не понять, упомянут ли кто-то: считаем, что да, — пусть разбирается модель
    mentionsEntity: 0.5,
    multiStep: /\sи\s.*(созда|добав|запиши|перенес)/i.test(text) ? 0.6 : 0.1,
    refersContext: /\b(его|её|ее|это|эту|этого|тут|туда|туда же)\b/i.test(text) ? 0.7 : 0.1,
    source: "rules",
  };
}
