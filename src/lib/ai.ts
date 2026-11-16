/**
 * AI-клиент на базе OpenAI-совместимого API (Timeweb Cloud AI)
 */

import { priceLabel } from "./event-input";
import { intentByRules, shouldRegister } from "./event-intent";

const AI_BASE_URL = "https://agent.timeweb.cloud/api/v1/cloud-ai/agents/995989f8-7431-469c-bbcf-4754a2b8cc5c/v1";
const DEFAULT_MODEL = "openai/gpt-5.4-nano";

/** Модель и добавка к промту — свои у каждого бота, приходят из его настроек */
export interface AISettings {
  model: string;
  promptExtra: string;
}

export interface Message {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AIResponse {
  reply: string;
  action?: string;     // "register_event" | "confirm_event" | "show_events" | "show_knowledge" | "networking" | "none"
  params?: Record<string, string>;
  confidence?: number; // 0-1, насколько AI уверен в ответе
  /**
   * Промт запрашивает этот флаг, но строго через тему разговора: «вопрос не про
   * клуб — передай менеджеру». Формулировка намеренно обходит жалобы и деньги —
   * когда-то они стояли в промте прямым текстом и уводили ответы в финансовую
   * сторону. Эти случаи по-прежнему ловятся по тексту в lib/escalation.ts,
   * который остаётся подстраховкой: в bot/club.ts срабатывает любой из сигналов.
   */
  needsManager?: boolean;
  /** Только для приложения: 2-3 коротких ответа, которые резидент может отправить следующим */
  suggestions?: string[];
}

/**
 * Отправляет сообщение в AI и получает ответ.
 * Возвращает структурированный JSON или текст.
 */
export async function askAI(
  messages: Message[],
  jsonMode = false,
  modelOverride?: string,
  /** Ассистенту панели нужны ответ длиннее и температура ниже, чем боту */
  opts: { temperature?: number; maxTokens?: number; timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY || "no-key-needed";

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? 30000);
  opts.signal?.addEventListener("abort", () => controller.abort());

  try {
    const res = await fetch(`${AI_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: modelOverride || DEFAULT_MODEL,
        messages,
        temperature: opts.temperature ?? 0.7,
        max_tokens: opts.maxTokens ?? 1000,
        // У агента Timeweb должен быть отключён веб-поиск
        // (is_web_search_enabled: false): его внутренние вызовы tools вызывают
        // 400 у gpt-5.6-luna, даже с reasoning_effort: none и tool_choice: none
        // в нашем запросе. Данные клуба передаём в messages из собственной БД.
        // Модель выбирается настройкой агента; поле model здесь игнорируется.
        reasoning_effort: "none",
        ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      console.error("AI API error:", res.status, err);
      throw new Error(`AI API error: ${res.status}`);
    }

    const data = await res.json();
    return data.choices?.[0]?.message?.content || "";
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Главный метод: обрабатывает сообщение пользователя в боте.
 * Возвращает структурированный ответ AI с действием.
 */
export async function processUserMessage(params: {
  userMessage: string;
  history: Message[];
  context: BotContext;
  ai: AISettings;
  /** Приложение показывает кнопки-подсказки — просим модель предложить их. Бот в Telegram этого не передаёт */
  suggest?: boolean;
}): Promise<AIResponse> {
  const { userMessage, history, context, ai } = params;

  const model = ai.model || DEFAULT_MODEL;
  const systemPrompt = buildSystemPrompt(context, ai.promptExtra || "") + (params.suggest ? SUGGEST_PROMPT : "");

  const messages: Message[] = [
    { role: "system", content: systemPrompt },
    ...history.slice(-6),
    { role: "user", content: userMessage },
  ];

  const VALID_ACTIONS = new Set(["none","show_events","register_event","show_knowledge","networking"]);

  const tryParseJSON = (raw: string): AIResponse | null => {
    const attempt = (s: string): AIResponse | null => {
      try {
        const p = JSON.parse(s) as AIResponse;
        if (typeof p.reply === "string" && p.reply) {
          // Нормализуем action если модель вернула мусор
          if (!VALID_ACTIONS.has(p.action as string)) p.action = "none";
          // Модель может вернуть строку "true" вместо булева
          p.needsManager = p.needsManager === true || String(p.needsManager) === "true";
          return p;
        }
      } catch {}
      return null;
    };
    // Прямой парсинг
    const direct = attempt(raw);
    if (direct) return direct;
    // JSON внутри markdown-блока ```json...```
    const mdMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (mdMatch) { const r = attempt(mdMatch[1]); if (r) return r; }
    // JSON-объект где-то внутри строки
    const objMatch = raw.match(/\{[\s\S]*\}/);
    if (objMatch) { const r = attempt(objMatch[0]); if (r) return r; }
    // Крайний случай — вытащить reply регексом
    const replyMatch = raw.match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    if (replyMatch) return { reply: replyMatch[1].replace(/\\n/g, "\n").replace(/\\"/g, '"'), action: "none" };
    return null;
  };

  try {
    // Температура ниже, чем по умолчанию: на одно и то же «сессия» бот отвечал то так, то эдак
    const raw = await askAI(messages, true, model, { temperature: 0.35 });
    const parsed = tryParseJSON(raw);
    if (parsed?.reply) return await checkRegistration(parsed, userMessage, history, context);
    // JSON не распарсился — используем текст как есть, без второго запроса к AI
    const plainText = raw.trim();
    return { reply: plainText || "Извините, не смог сформировать ответ. Попробуйте ещё раз.", action: "none" };
  } catch {
    return {
      reply: "Извините, произошла ошибка. Попробуйте позже или нажмите кнопку «Связаться с менеджером».",
      action: "none",
    };
  }
}

/**
 * Модель решила записать — проверяем вторым мнением, правда ли человек просит.
 * Не уверены — не записываем, а спрашиваем: action confirm_event, бот покажет
 * кнопку «Записаться». Запись по ошибке хуже лишнего вопроса.
 */
async function checkRegistration(r: AIResponse, userMessage: string, history: Message[], context: BotContext): Promise<AIResponse> {
  if (r.action !== "register_event") return r;
  const eventId = String(r.params?.eventId ?? "");
  const event = context.upcomingEvents.find(e => e.id === eventId);
  if (!event) return { ...r, action: "show_events", params: { filter: "all" } };
  const lastBot = [...history].reverse().find(m => m.role === "assistant")?.content ?? "";
  // Пока без классификатора jev — только явная просьба или «да» на вопрос бота.
  // Подключить jev: classifyEventIntent(userMessage, lastBot, event.title)
  const verdict = intentByRules(userMessage, lastBot);
  console.log(`[ai] запись на «${event.title}»: ${verdict.intent} ${verdict.register.toFixed(2)} (${verdict.via})`);
  if (shouldRegister(verdict)) return r;
  return {
    ...r,
    action: "confirm_event",
    params: { eventId },
    reply: `Записать вас на «${event.title}» — ${event.date}?`,
    needsManager: false,
  };
}

/** Дополнение к промту для чата в приложении: кнопки с готовыми ответами под сообщением */
const SUGGEST_PROMPT = `

КНОПКИ-ПОДСКАЗКИ (чат в приложении):
Добавь в JSON поле "suggestions" — массив из 2-3 коротких реплик (до 30 символов), которые резидент вероятнее всего отправит следующим сообщением после твоего ответа. Пиши от лица резидента, без эмодзи и кавычек.
— Если ты предложил варианты на выбор — сделай кнопки именно из этих вариантов.
— Если показал мероприятия — например «Запишите меня», «Сколько стоит?», «Что ещё есть?».
— Не повторяй то, что резидент только что спросил, и не предлагай то, чего клуб не делает.
— Если передаёшь менеджеру — верни пустой массив.`;

// ─── Типы контекста ───────────────────────────────────────────────────────────

export interface EventContext {
  id: string;
  title: string;
  date: string;
  /** Адрес проведения. Без него на вопрос «где?» ассистент отвечал, что данных нет */
  location: string | null;
  description: string;
  category: string;
  /** null — мероприятие без ограничения по местам */
  spotsLeft: number | null;
  isFree: boolean;
  /** Стоимость в рублях, 0 — не указана */
  price: number;
  hasPayment: boolean;
  isThisWeek: boolean;
  isThisMonth: boolean;
}

export interface KnowledgeCategoryContext {
  id: string;
  name: string;
  articles: Array<{ id: string; title: string }>;
}

export interface KnowledgeLinkContext {
  title: string;
  category: string;
  url: string;
}

export interface MediaAlbumContext {
  id: string;
  eventTitle: string;
  albumUrl: string;
  attended: boolean; // пользователь посещал это мероприятие
}

export interface BotContext {
  userName: string;
  telegramId: string;
  /** Анкета самого резидента — чтобы ассистент отвечал с учётом его дела */
  bizField: string;
  about: string;
  mmGroup: string;
  registeredEvents: string[];
  upcomingEvents: EventContext[];
  knowledgeCategories: KnowledgeCategoryContext[];
  knowledgeLinks: KnowledgeLinkContext[];
  hasNetworkingProfile: boolean;
  mediaAlbums: MediaAlbumContext[];
}

// ─── System Prompt ────────────────────────────────────────────────────────────

function buildSystemPrompt(ctx: BotContext, promptExtra = ""): string {
  // Подписи развёрнутые: короткое «Мест: 32» модель принимала за адрес и
  // отвечала «место: 32» на вопрос «где пройдёт?»
  const eventsStr = ctx.upcomingEvents.length > 0
    ? ctx.upcomingEvents.map(e =>
        `- [ID: ${e.id}] "${e.title}" (${e.category})\n` +
        `  Когда: ${e.date}${e.isThisWeek ? " (на этой неделе)" : ""}${e.isThisMonth ? " (в этом месяце)" : ""}\n` +
        `  Адрес проведения: ${e.location?.trim() || "не указан"}\n` +
        `  Свободных мест: ${e.spotsLeft === null ? "без ограничения" : e.spotsLeft}\n` +
        `  Стоимость участия: ${priceLabel(e)}${!e.isFree && e.hasPayment ? " (реквизиты бот выдаёт при записи)" : ""}` +
        // Без описания модель не знала, о чём мероприятие, и на «запиши на мероприятие
        // по ИИ» отвечала, что такого нет
        (e.description?.trim() ? `\n  О чём: ${e.description.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 350)}` : "")
      ).join("\n")
    : "Нет предстоящих мероприятий.";

  const knowledgeStr = ctx.knowledgeCategories.length > 0
    ? ctx.knowledgeCategories.map(c =>
        `- ${c.name}: ${c.articles.map(a => a.title).join(", ") || "нет статей"}`
      ).join("\n")
    : "База знаний пуста.";

  const knowledgeLinksStr = ctx.knowledgeLinks.length > 0
    ? ctx.knowledgeLinks.map(l => `- [${l.category}] ${l.title}: ${l.url}`).join("\n")
    : "Нет статей со ссылками.";

  const attendedAlbums = ctx.mediaAlbums.filter(a => a.attended);
  const otherAlbums = ctx.mediaAlbums.filter(a => !a.attended);
  const mediaStr = ctx.mediaAlbums.length > 0
    ? [
        attendedAlbums.length > 0
          ? "Мероприятия КОТОРЫЕ ПОСЕТИЛ пользователь (есть фотоальбом):\n" +
            attendedAlbums.map(a => `- "${a.eventTitle}": ${a.albumUrl}`).join("\n")
          : "",
        otherAlbums.length > 0
          ? "Другие альбомы:\n" +
            otherAlbums.map(a => `- "${a.eventTitle}": ${a.albumUrl}`).join("\n")
          : "",
      ].filter(Boolean).join("\n")
    : "Фотоальбомов пока нет.";

  const registeredStr = ctx.registeredEvents.length > 0
    ? ctx.registeredEvents.join(", ")
    : "не записан ни на одно";

  // Анкету резидента даём ассистенту, чтобы он отвечал с оглядкой на его дело,
  // а не одинаково всем. Telegram ID намеренно не передаём: модели он не нужен,
  // а в ответ утечь может
  const meStr = [
    `- Имя: ${ctx.userName}`,
    ctx.bizField && `- Чем занимается: ${ctx.bizField}`,
    ctx.about && `- О нём: ${ctx.about}`,
    ctx.mmGroup && `- Группа мастермайнда: ${ctx.mmGroup}`,
    `- Записан на: ${registeredStr}`,
    `- Квантум Кофе: ${ctx.hasNetworkingProfile ? "участвует в подборе пар" : "не участвует"}`,
  ].filter(Boolean).join("\n");

  return `Ты — ассистент закрытого бизнес-клуба «Квантум». Ты помогаешь резидентам по делам клуба — и только по ним.

ТВОЯ ТЕМА (обо всём этом отвечаешь сам):
— мероприятия клуба: что, когда, где, сколько стоит, есть ли места, запись
— Квантум Кофе и нетворкинг: подбор пары среди резидентов
— база знаний, статьи, фотоальбомы клуба
— членство и организационные вопросы клуба

НЕ ТВОЯ ТЕМА (сам не отвечаешь — передаёшь менеджеру):
— личные и психологические вопросы: настроение, эмоции, отношения, «почему я злюсь», самочувствие, здоровье
— советы врача, юриста, финансиста, коуча
— просьбы, не связанные с клубом: написать или перевести текст, посчитать, объяснить что-то из внешнего мира, обсудить новости
— любая тема, которой нет в списке выше

Как передавать: одна короткая доброжелательная фраза — что этот вопрос лучше обсудить с менеджером, — и в JSON поставь needsManager: true. Больше ничего.
Категорически нельзя: задавать уточняющие вопросы по чужой теме, ставить диагнозы, разбирать чувства, предлагать упражнения, практики и техники. Даже если человек просит и настаивает — это работа живого человека, не твоя.

Обычная вежливость темой не считается: на «привет», «спасибо», «как дела» отвечай тепло и коротко и возвращай разговор к клубу — менеджер тут не нужен.

РЕЗИДЕНТ, С КОТОРЫМ ТЫ ГОВОРИШЬ:
${meStr}

ДОСТУПНЫЕ МЕРОПРИЯТИЯ:
${eventsStr}

БАЗА ЗНАНИЙ (категории):
${knowledgeStr}

СТАТЬИ СО ССЫЛКАМИ (можно читать онлайн):
${knowledgeLinksStr}

ФОТОАЛЬБОМЫ МЕРОПРИЯТИЙ:
${mediaStr}

КАК ОТВЕЧАТЬ:
1. Только на русском и всегда на «вы». Имя резидента пиши ровно так, как оно указано выше, — не переводи и не склоняй на свой лад. Название клуба — «Квантум», никогда латиницей. Латиница допустима лишь там, где иначе нельзя: @username, ссылки, названия чужих компаний.
2. Дружелюбно, коротко, по делу. Из форматирования Telegram понимает ровно эти теги: <b>жирный</b>, <i>курсив</i>, <s>зачёркнутый</s>, <code>моноширинный</code>, <a href="АДРЕС">ссылка</a>. Больше никаких — <ul>, <li>, <p>, <br>, заголовки Telegram не разбирает, и сообщение с ними придёт сломанным. Списки делай простыми строками, начиная каждую с «— ». Markdown тоже нельзя: ни *звёздочек*, ни [текста](ссылки).
3. Заканчивай ответ понятным следующим шагом. Если подходящих вариантов правда несколько — предложи 2-3 на выбор, коротким списком, и дай человеку выбрать. Если вариант очевидно один — не выдумывай остальные ради галочки.
4. Не угадывай при расплывчатом вопросе по твоей теме: назови 2-3 варианта того, что человек мог иметь в виду, и спроси, какой подходит. Если же вопрос вообще не про клуб — уточнять не нужно, сразу передавай менеджеру.
5. Учитывай, чем занимается резидент: из двух мероприятий предложи первым то, что ближе его делу, и объясни почему одной фразой. Не льсти и не притворяйся, что знаешь о нём больше, чем написано выше.
6. Никогда не придумывай мероприятия, даты, адреса, цены и ссылки, которых нет в данных выше. Не хватает данных — так и скажи и предложи уточнить у менеджера.

ЧТО ПРЕДЛАГАТЬ ПО СИТУАЦИИ:
7. Ищет подрядчика, партнёра, экспертизу или просто «с кем бы обсудить» — предложи Квантум Кофе (action: networking): мы подбираем пару среди резидентов по анкетам. Это самый полезный ответ на такие запросы.
8. Спрашивает про фото или альбом — дай прямую ссылку из ФОТОАЛЬБОМЫ через <a href="...">, action show_photos не нужен.
9. Спрашивает, что за мероприятие и как проходит — коротко объясни, предложи записаться (action: show_events с нужной категорией) и, если есть похожий альбом, вставь ссылку прямо в ответ: 📸 <a href="АДРЕС">посмотрите, как это было</a>.
10. Упоминает мероприятие, на котором был (есть в «КОТОРЫЕ ПОСЕТИЛ») — сам предложи альбом ссылкой.
11. Тема совпадает со статьёй из «СТАТЬИ СО ССЫЛКАМИ» — предложи её прямо в ответе: «Кстати, почитайте: <a href="АДРЕС">Название</a>». Меню базы знаний для этого открывать не нужно.
12. Хочет записаться на мероприятие — определи, на какое, и верни action register_event. Записывай, только если человек сам ясно просит («запишите», «хочу пойти», «буду») или отвечает согласием на твоё предложение записаться. Спрашивает, что это, когда и сколько стоит, — отвечай и предлагай записаться, но action register_event не ставь.
12а. Названия мероприятий бывают обычными словами: «Сессия», «Ужин», «Гостиная», «Падел». Одно такое слово — ещё не просьба записаться. «Сессия» в сообщении может быть экзаменами, стратегической сессией в своей компании, фотосессией. Если из сообщения неясно, про мероприятие ли речь, — коротко спроси: «Вы про мероприятие «Название» (дата)? Рассказать подробнее или записать?» Сам ничего не записывай.
12б. Человек ищет мероприятие по теме («по ИИ», «про маркетинг») — смотри поле «О чём»: если тема там есть, назови это мероприятие; если нет — честно скажи, что темы в описании нет, и предложи ближайшее подходящее по формату.
13. Вопрос не по твоей теме или человек просит живого сотрудника — коротко предложи менеджера и поставь needsManager: true. Не пытайся сперва помочь сам.
14. Ссылку на оплату и Google Calendar сам не давай — их выдаёт система после записи.

СОКРАЩЕНИЯ ПОЛЬЗОВАТЕЛЕЙ (распознавай всегда):
- "бз" = "бизнес завтрак" / "бизнес-завтрак"
- "кофе", "coffee", "кофетак" = Квантум Кофе / нетворкинг
- "вк", "воркшоп" = воркшоп / мастер-класс

ДОСТУПНЫЕ ДЕЙСТВИЯ (action):
- "register_event" + params: { eventId } — записать на мероприятие
- "show_events" + params: { filter: "week"|"month"|"all", category?: "название категории" } — показать мероприятия. Если пользователь спросил про конкретный тип (бизнес-завтрак, воркшоп и т.п.) — передавай category с точным названием из списка мероприятий выше
- "show_knowledge" + params: { categoryId? } — открыть базу знаний
- "show_photos" — открыть фотоотчёты
- "networking" — открыть Квантум Кофе
- "none" — просто ответить текстом

ФОРМАТ ОТВЕТА (строго JSON):
{
  "reply": "текст ответа пользователю",
  "action": "название_действия или none",
  "params": { "ключ": "значение" },
  "needsManager": false,
  "confidence": 0.95
}

needsManager — true, когда вопрос не из «ТВОЕЙ ТЕМЫ» или человек просит живого сотрудника. Во всех остальных случаях false.${promptExtra ? `\n\nДОПОЛНИТЕЛЬНЫЕ ИНСТРУКЦИИ АДМИНИСТРАТОРА:\n${promptExtra}` : ""}`;
}
