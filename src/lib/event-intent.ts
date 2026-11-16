/**
 * Просит ли человек записать его на мероприятие — или просто сказал слово.
 *
 * У мероприятий бывают названия-обычные слова: «Сессия», «Ужин», «Гостиная».
 * Большая модель, увидев «сессия», иногда сразу возвращала «записать», хотя
 * человек спрашивал, что это, или писал про сессию в своей компании. Запись —
 * действие с последствиями (заявка менеджеру, место, оплата), поэтому
 * решение модели проверяем вторым мнением: быстрый классификатор SystemOne
 * (jev) смотрит на сообщение и на прошлую реплику бота. Не уверен — бот не
 * записывает, а спрашивает с кнопкой «Записаться».
 *
 * Сейчас бот работает только на правилах (intentByRules): так решили для
 * первой выкладки. Классификатор готов и проверен — подключается в ai.ts.
 */

const ENDPOINT = "https://api.timeweb.ai/v1/systemone";
const MODEL = "jev-1.13.0";
const TIMEOUT_MS = 6000;
/** С такой вероятностью «просит записать» записываем без вопроса */
export const REGISTER_SURE = 0.6;

export const EVENT_INTENTS = {
  register: "Сам просит записать его на мероприятие клуба или соглашается на предложение бота записаться: «запишите», «хочу пойти», «буду», «да, записывайте», «на сессию»",
  info: "Спрашивает о мероприятии — что это, когда, где, сколько стоит, как проходит, — но записаться пока не просит",
  cancel: "Хочет отменить запись, говорит, что не придёт, или переносит",
  general: "Слово совпадает с названием мероприятия, но речь о другом: учёба и экзамены, стратегическая сессия в своей компании, сессия с психологом, фотосессия, ужин дома",
  other: "Другое: приветствие, вопрос про клуб в целом, нетворкинг, статьи, оплата членства",
} as const;

export type EventIntent = keyof typeof EVENT_INTENTS;

export interface IntentVerdict { intent: EventIntent; register: number; via: "jev" | "rules" }

/**
 * Запасной путь, если классификатор недоступен: записываем только при явной
 * просьбе. «Да» и прочие согласия засчитываем, лишь когда бот прямо перед этим
 * предлагал записаться
 */
export function intentByRules(message: string, previousBotReply = ""): IntentVerdict {
  const m = message.toLowerCase().replace(/ё/g, "е").trim();
  const asked = /записать вас|записаться\?|хотите записаться|записываю\?|запишу вас\?/i.test(previousBotReply);
  if (/(отмен|не приду|не смогу|не пойду|перенес)/.test(m)) return { intent: "cancel", register: 0, via: "rules" };
  if (/(запиш|записат|записыв|зарегистр|хочу (пойти|прийти|попасть|на )|приду|буду участвовать|буду на |иду на|пойду на)/.test(m)) {
    return { intent: "register", register: 0.9, via: "rules" };
  }
  // «На сессию» — ответ на вопрос «записать вас на … или …?»
  if (asked && /^(да|давайте|давай|ок|окей|конечно|хорошо|го|угу|ага|да,? .*|на .{2,40})$/.test(m)) return { intent: "register", register: 0.8, via: "rules" };
  return { intent: "other", register: 0, via: "rules" };
}

export async function classifyEventIntent(message: string, previousBotReply = "", eventTitle = ""): Promise<IntentVerdict> {
  const key = process.env.TIMEWEB_AI_API_KEY;
  if (!key) return intentByRules(message, previousBotReply);
  try {
    const state =
      (eventTitle ? `В клубе есть мероприятие с названием «${eventTitle}».\n` : "") +
      (previousBotReply ? `Прошлая реплика бота клуба: ${previousBotReply.replace(/<[^>]+>/g, "").slice(0, 500)}\n` : "") +
      `Сообщение резидента боту клуба: ${message.slice(0, 1000)}`;
    const res = await fetch(ENDPOINT, {
      method: "POST",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: MODEL,
        state,
        questions: {
          intent: {
            type: "choice",
            instructions: "Чего хочет резидент? «Записаться» — только если он сам об этом просит или соглашается на предложение бота записаться.",
            criteria: EVENT_INTENTS,
          },
        },
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const a = (await res.json())?.answers?.intent as { choice?: string; probabilities?: Record<string, unknown> } | undefined;
    if (!a?.choice || !(a.choice in EVENT_INTENTS)) throw new Error("нет ответа");
    const p = a.probabilities?.register;
    return { intent: a.choice as EventIntent, register: typeof p === "number" ? p : a.choice === "register" ? 1 : 0, via: "jev" };
  } catch (e) {
    console.error("[event-intent] классификатор недоступен:", (e as Error).message);
    return intentByRules(message, previousBotReply);
  }
}

export const shouldRegister = (v: IntentVerdict) => v.intent === "register" && v.register >= REGISTER_SURE;
