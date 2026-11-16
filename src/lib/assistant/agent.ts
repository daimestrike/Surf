/**
 * ИИ-ассистент панели: классификатор → модель с инструментами.
 *
 * 1. Классификатор (classifier.ts) понимает намерение и раздел. Простое
 *    «открой задачи» исполняем сразу, посторонние темы — вежливо отводим.
 * 2. Остальное решает большая модель (агент Timeweb, gpt-5.6-luna). Ей даём
 *    только инструменты нужных разделов. Протокол — JSON, не встроенные tools:
 *    у агента Timeweb они конфликтуют с его собственными вызовами.
 * 3. Модель вызывает чтение — мы выполняем и возвращаем ей результат; так до
 *    нескольких кругов. Переходы и изменения она только заявляет: переходы
 *    исполняются в браузере сразу, изменения становятся карточками, которые
 *    сотрудник проверяет и подтверждает (см. tools-write.ts).
 * 4. Каждый вызов проверяется схемой и самим инструментом. Ошибку отдаём
 *    модели — она ищет нужный id, правит формат или спрашивает сотрудника.
 */

import { randomUUID } from "node:crypto";
import { askAI, type Message } from "@/lib/ai";
import { prisma } from "@/lib/prisma";
import { mskParts, formatMsk } from "@/lib/msk";
import { classify, INTENTS, type Classification } from "./classifier";
import { READ_TOOLS } from "./tools-read";
import { NAV_TOOLS, WRITE_TOOLS } from "./tools-write";
import { PAGES, canOpen, pageByKey, pageOfPath } from "./pages";
import type { AssistantReply, ChatTurn, Nav, Proposal, Step, Tool, Who } from "./types";

const TOOL_SECTIONS: Record<string, import("@/lib/section-access").SectionKey> = {
  today: "dashboard", list_tasks: "tasks", get_task: "tasks", open_task: "tasks",
  create_task: "tasks", update_task: "tasks", comment_task: "tasks",
  list_events: "events", get_event: "events", create_event: "events", update_event: "events",
  register_to_event: "events", add_event_guest: "events",
  create_resident: "users", update_resident: "users", move_stage: "pipeline", assign_person: "pipeline",
  create_article: "knowledge", create_broadcast: "broadcasts", reply_dialog: "dialogs",
  pipeline_overview: "pipeline", expiring_memberships: "users", recent_dialogs: "dialogs", club_numbers: "analytics",
};
export const TOOLS: Tool[] = [...READ_TOOLS, ...NAV_TOOLS, ...WRITE_TOOLS].map(tool => ({
  ...tool,
  deny: (who: Who) => {
    const section = TOOL_SECTIONS[tool.name];
    if (section && !who.sections.includes(section)) return "Доступ к разделу закрыт супер-администратором";
    return tool.deny?.(who) ?? null;
  },
}));
export const toolByName = (name: string) => TOOLS.find(t => t.name === name);

const MAX_ROUNDS = 6;
/** На автопилоте поручение может идти в несколько действий подряд */
const MAX_ROUNDS_AUTO = 14;
const MAX_FIX_ROUNDS = 2;
/** Предохранитель: столько изменений за один ход ассистент делает сам, дальше — карточками */
const MAX_AUTO_ACTIONS = 10;
const RESULT_LIMIT = 7000;

export type AssistantEvent =
  | { type: "status"; text: string }
  | { type: "classified"; classification: Classification }
  | { type: "step"; step: Step };

interface Input {
  who: Who;
  message: string;
  history: ChatTurn[];
  /** Где сотрудник: путь со строкой запроса */
  path: string;
  /**
   * Автопилот: внутренние обратимые изменения ассистент выполняет сам и идёт
   * дальше по поручению. То, что уходит людям или необратимо, всё равно ждёт
   * кнопки (Prepared.outward / confirm)
   */
  auto: boolean;
  signal?: AbortSignal;
  emit: (e: AssistantEvent) => void;
}

// ── Первая ступень: быстрые ответы по классификатору ────────────────────────

function fastPath(c: Classification, message: string, who: Who): Omit<AssistantReply, "classification" | "steps" | "memo"> | null {
  const top = c.sections[0];
  if (
    c.source === "model" && c.intent === "navigate" && c.intentConfidence >= 0.8 && top && top.p >= 0.7 &&
    c.mentionsEntity < 0.4 && c.refersContext < 0.5 && c.multiStep < 0.4 && message.length <= 80
  ) {
    const page = pageByKey(top.key);
    if (!page) return null;
    if (!canOpen(page, who)) {
      return { reply: `Раздел «${page.label}» вам недоступен — его открывает супер-админ.`, navigate: [], proposals: [], suggestions: [], fast: true };
    }
    return {
      reply: `Открываю «${page.label}».`, navigate: [{ href: page.href, label: page.label }], proposals: [], fast: true,
      suggestions: SUGGESTIONS[page.key] ?? [],
    };
  }
  if (c.source === "model" && c.intent === "offtopic" && c.intentConfidence >= 0.9 && c.mentionsEntity < 0.5) {
    return {
      reply: "Я помогаю с работой клуба и панелью: найти человека, поставить задачу, завести мероприятие, перевести заявку по воронке, подготовить рассылку. Чем помочь?",
      navigate: [], proposals: [], suggestions: ["Что горит сегодня?", "Мои задачи на неделю", "Ближайшие мероприятия"], fast: true,
    };
  }
  return null;
}

/** Подсказки следующего шага по разделу — когда модель их не предложила */
const SUGGESTIONS: Record<string, string[]> = {
  dashboard: ["Что горит сегодня?", "У кого истекает членство?"],
  tasks: ["Мои просроченные задачи", "Поставь задачу на завтра"],
  pipeline: ["Сколько заявок в работе?", "Кто ждёт оплату?"],
  events: ["Ближайшие мероприятия", "Создай бизнес-завтрак"],
  users: ["Найди резидента", "Заведи нового резидента"],
  broadcasts: ["Запланируй рассылку", "Ближайшие мероприятия"],
  dialogs: ["Кто писал последним?"],
};

// ── Выбор инструментов по разделам ──────────────────────────────────────────

function pickTools(c: Classification, who: Who, path: string): Tool[] {
  const allowed = TOOLS.filter(t => !t.deny?.(who));
  // Неуверенность, несколько поручений или ключевые слова вместо модели —
  // даём всё: лишний инструмент дешевле, чем не найденный
  if (c.source === "rules" || c.intentConfidence < 0.55 || c.multiStep >= 0.5) return allowed;
  const keys = new Set(c.sections.filter(s => s.p >= 0.12).slice(0, 3).map(s => s.key));
  const here = pageOfPath(path);
  if (here) keys.add(here.key);
  if (c.intent === "chat" || c.intent === "help" || c.intent === "offtopic") {
    return allowed.filter(t => t.sections === "core" || t.kind === "read" && t.sections.some(s => keys.has(s)));
  }
  return allowed.filter(t => t.sections === "core" || t.sections.some(s => keys.has(s)));
}

// ── Промт ──────────────────────────────────────────────────────────────────

const WEEKDAYS = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];

/** Календарь на две недели: «в четверг» и «через неделю» модель путает без него */
function calendar(now: Date): string {
  const lines: string[] = [];
  for (let i = 0; i < 15; i++) {
    const p = mskParts(new Date(now.getTime() + i * 86_400_000));
    const iso = `${p.year}-${String(p.month + 1).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
    lines.push(`${i === 0 ? "сегодня" : i === 1 ? "завтра" : i === 2 ? "послезавтра" : WEEKDAYS[p.dow]} ${WEEKDAYS[p.dow]} = ${iso}`);
  }
  return lines.join("; ");
}

/** Что сейчас открыто у сотрудника — чтобы «его», «это мероприятие» что-то значили */
async function whereNow(path: string, who: Who): Promise<string> {
  const url = new URL(path || "/", "http://panel.local");
  const page = pageOfPath(url.pathname);
  const parts = [`страница «${page?.label ?? url.pathname}» (${url.pathname})`];
  const card = /^(lead|user):(.+)$/.exec(url.searchParams.get("card") ?? "") ?? (url.pathname.match(/^\/users\/([^/]+)$/) ? ["", "user", url.pathname.split("/")[2]] : null);
  if (card && (who.sections.includes(card[1] === "user" ? "users" : "pipeline"))) {
    const [, kind, id] = card;
    const row = kind === "user"
      ? await prisma.user.findUnique({ where: { id }, select: { firstName: true, lastName: true } })
      : await prisma.lead.findUnique({ where: { id }, select: { firstName: true, lastName: true } });
    if (row) parts.push(`открыта карточка ${kind === "user" ? "резидента" : "заявки"} ${row.firstName} ${row.lastName ?? ""} (${kind}:${id})`.replace(/\s+\(/, " ("));
  }
  const taskId = url.searchParams.get("task");
  if (taskId) {
    const t = await prisma.task.findUnique({ where: { id: taskId }, select: { title: true } });
    if (t) parts.push(`открыта задача «${t.title}» (task:${taskId})`);
  }
  return parts.join("; ");
}

function toolLine(t: Tool): string {
  return `- ${t.name} ${t.args} — ${t.about}`;
}

async function systemPrompt(who: Who, c: Classification, tools: Tool[], path: string, auto: boolean): Promise<string> {
  const now = new Date();
  const reads = tools.filter(t => t.kind === "read");
  const navs = tools.filter(t => t.kind === "nav");
  const writes = tools.filter(t => t.kind === "write");
  const sections = c.sections.slice(0, 3).filter(s => s.p >= 0.1).map(s => `${pageByKey(s.key)?.label ?? s.key} ${Math.round(s.p * 100)}%`).join(", ") || "не определён";
  const pages = PAGES.map(p => {
    const params = p.params ? ` [параметры: ${Object.entries(p.params).map(([k, v]) => `${k} — ${v}`).join("; ")}]` : "";
    return `- ${p.key} «${p.label}»: ${p.about}${params}${canOpen(p, who) ? "" : " — НЕДОСТУПЕН этому сотруднику"}`;
  }).join("\n");

  return `Ты — ИИ-ассистент панели управления закрытого бизнес-клуба «Квантум». С тобой работает сотрудник клуба: ${who.name}, ${who.superAdmin ? "супер-админ (видит и может всё)" : `ассистент${who.analytics ? ", аналитика открыта" : ""}`}.
Сейчас ${formatMsk(now, { weekday: "long" })} по Москве. Календарь: ${calendar(now)}.
Где сотрудник: ${await whereNow(path, who)}.

Классификатор понял запрос так: намерение — ${c.intent} («${INTENTS[c.intent]}», уверенность ${Math.round(c.intentConfidence * 100)}%), раздел — ${sections}. Это подсказка: если по смыслу иначе — делай по смыслу.

КАК ТЫ РАБОТАЕШЬ
${auto ? `АВТОПИЛОТ ВКЛЮЧЁН. Ты сам доводишь поручение до конца: разбей его на шаги и выполняй их по очереди, не спрашивая разрешения на каждый.
— Внутренние изменения (задачи, карточки, гости, правки мероприятий, передача сотруднику) система выполняет сразу и возвращает тебе результат с id — используй его в следующем шаге. Например: завёл резидента → получил user:id → записал его на мероприятие → поставил задачу.
— То, что уходит людям или необратимо (сообщения и рассылки резидентам, запись с уведомлением, показ в боте, отказ, выход, подтверждение оплаты, возможный дубль), система покажет сотруднику карточкой. Делай остальное, а если дальнейшие шаги зависят от его решения — опиши их в "next": окно продолжит с этого места, когда он ответит.
— После каждого шага проверяй результат. Ошибка — исправь и повтори или объясни сотруднику, что мешает.
— Закончил — коротко отчитайся, что сделано, со ссылками, и не повторяй уже выполненное.` : `Ты находишь и показываешь данные, открываешь разделы и карточки, готовишь изменения. Изменения сам не выполняешь: кладёшь их в calls, система проверяет и показывает сотруднику карточку с полями — он правит и нажимает кнопку. Поэтому смело готовь действие, когда данных хватает, но ничего не выдумывай.`}

ПРАВИЛА
1. id — только из результатов инструментов или из памяти разговора ([Данные: …]). Нужен человек, мероприятие, задача — сначала search или list_*.
2. Нашлось несколько подходящих — не выбирай наугад: коротко перечисли и спроси, о ком речь. Нашёлся один — действуй.
3. Не хватает обязательного (дата мероприятия, кого записать, причина отказа) — спроси одним коротким вопросом. Необязательное не выпытывай.
4. Даты по МСК: "YYYY-MM-DD" или "YYYY-MM-DDTHH:mm", «завтра», «в четверг» — по календарю выше. Для задачи без названного времени ставь только дату.
5. «Его», «её», «этого» — это открытая карточка или последний человек из разговора.
6. Удалять ты не умеешь: открой нужную карточку или раздел и подскажи, что удаляется через меню «⋯». Оплаты, членство, тарифы, счета не меняешь — подскажи раздел.
7. Только дела клуба и панели. Посторонние темы — одной фразой вежливо верни к работе.
8. Тексты для резидентов (рассылка, ответ в диалоге) пиши от клуба «Квантум», на «вы», коротко и по-человечески.
9. Переход (open_page, open_card, open_task) — когда просят открыть или когда так удобнее показать найденное. Не прыгай по разделам без нужды.
10. Экономь круги: всё нужное чтение отправляй одним ответом, несколькими calls сразу (например, search человека и list_events). В search пиши имя в начальной форме: «Колчин», а не «Колчину». Несколько действий в одном ответе тоже можно: создать задачу и открыть карточку.
11. Отвечай сотруднику коротко, по-русски, на «вы». Списки — строками с «— ». Жирный — **так**. Упоминая человека, задачу или мероприятие, давай ссылку: [Имя](user:ID), [Имя](lead:ID), [Задача](task:ID), [Раздел](/путь).
12. Подготовив изменение, не пересказывай все поля — сотрудник видит карточку. Скажи одной фразой, что подготовил и на что обратить внимание.
13. Вопрос «как сделать самому» — объясни по шагам в 2–4 строки и предложи сделать за сотрудника.

ИНСТРУМЕНТЫ ЧТЕНИЯ (выполняются сразу, результат вернётся тебе):
${reads.map(toolLine).join("\n")}

ПЕРЕХОДЫ (исполняются у сотрудника сразу):
${navs.map(toolLine).join("\n")}

ИЗМЕНЕНИЯ (${auto ? "внутренние выполнятся сразу, остальные сотрудник подтвердит" : "сотрудник проверит и подтвердит"}):
${writes.length ? writes.map(toolLine).join("\n") : "— для этого запроса не нужны"}

РАЗДЕЛЫ ПАНЕЛИ:
${pages}

ФОРМАТ ОТВЕТА — строго JSON, без текста вокруг:
{"calls": [{"tool": "имя", "args": {…}}], "reply": "текст сотруднику", "suggestions": ["до 3 коротких следующих шагов — словами сотрудника"], "next": "что останется сделать после подтверждений сотрудника, или пусто"}
Нужны данные — верни в calls только чтение, reply оставь пустым: результаты придут следующим сообщением. Данных хватает — верни переходы и изменения в calls и напиши reply. Просто ответ — "calls": [].${auto ? " Всё сделано — \"calls\": [] и итоговый reply." : ""}`;
}

// ── Разбор ответа модели ────────────────────────────────────────────────────

interface ModelTurn {
  calls: Array<{ tool: string; args: unknown }>;
  reply: string;
  suggestions: string[];
  next: string;
}

function parseTurn(raw: string): ModelTurn | null {
  const attempt = (s: string): ModelTurn | null => {
    try {
      const p = JSON.parse(s);
      if (!p || typeof p !== "object") return null;
      const calls = Array.isArray(p.calls) ? p.calls.filter((c: unknown) => c && typeof c === "object" && typeof (c as { tool?: unknown }).tool === "string")
        .map((c: { tool: string; args?: unknown }) => ({ tool: c.tool, args: c.args ?? {} })) : [];
      return {
        calls,
        reply: typeof p.reply === "string" ? p.reply.trim() : "",
        suggestions: Array.isArray(p.suggestions) ? p.suggestions.map(String).map((s: string) => s.trim()).filter(Boolean).slice(0, 3) : [],
        next: typeof p.next === "string" ? p.next.trim().slice(0, 600) : "",
      };
    } catch { return null; }
  };
  return attempt(raw) ?? attempt(raw.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1] ?? "") ?? attempt(raw.match(/\{[\s\S]*\}/)?.[0] ?? "");
}

const json = (v: unknown) => { const s = JSON.stringify(v); return s.length > RESULT_LIMIT ? s.slice(0, RESULT_LIMIT) + "…(обрезано)" : s; };

/** Подпись шага для сотрудника: «Нашёл в резидентах: Петров» */
function stepLabel(tool: string, args: Record<string, unknown>): string {
  const q = typeof args.query === "string" ? `«${args.query}»` : "";
  const labels: Record<string, string> = {
    search: `Поиск ${q}`, get_person: "Открыл карточку", today: "Посмотрел «Сегодня»", list_tasks: "Посмотрел задачи",
    get_task: "Открыл задачу", list_events: "Посмотрел мероприятия", get_event: "Открыл мероприятие", list_staff: "Посмотрел сотрудников",
    list_options: "Заглянул в справочник", pipeline_overview: "Посмотрел воронку", expiring_memberships: "Проверил членства",
    recent_dialogs: "Посмотрел диалоги", club_numbers: "Посчитал цифры клуба", attendance_report: "Посчитал посещаемость",
  };
  return labels[tool] ?? tool;
}

/**
 * Память на следующий ход: кого и что нашли, с id. Модель видит её в истории
 * как [Данные: …] — и на «запиши его тоже» знает, о ком речь
 */
function collectMemo(results: unknown[]): string[] {
  const out: string[] = [];
  const KIND: Record<string, string> = { residents: "user", leads: "lead", events: "event", tasks: "task", participants: "user" };
  const walk = (v: unknown, kind?: string) => {
    if (out.length >= 25 || !v || typeof v !== "object") return;
    if (Array.isArray(v)) { v.forEach(x => walk(x, kind)); return; }
    const o = v as Record<string, unknown>;
    const label = o.name ?? o.title;
    const ref = typeof o.ref === "string" ? o.ref : null;
    const k = typeof o.kind === "string" ? o.kind : kind;
    if (ref && label) out.push(`${ref} ${label}`);
    else if (typeof o.id === "string" && label && k) out.push(`${k}:${o.id} ${label}`);
    else if (typeof o.userId === "string" && label) out.push(`user:${o.userId} ${label}`);
    if (typeof o.dialogId === "string" && o.resident) out.push(`dialog:${o.dialogId} ${o.resident}`);
    if (typeof o.card === "string" && label) out.push(`${o.card} ${label}`);
    for (const [key, val] of Object.entries(o)) if (typeof val === "object") walk(val, KIND[key] ?? (key === "events" ? "event" : k));
  };
  results.forEach(r => walk(r));
  return [...new Set(out)];
}

// ── Главный цикл ────────────────────────────────────────────────────────────

export async function runAssistant({ who, message, history, path, auto, signal, emit }: Input): Promise<AssistantReply> {
  emit({ type: "status", text: "Разбираю запрос…" });
  const lastReply = [...history].reverse().find(t => t.role === "assistant")?.content ?? "";
  const classification = await classify(message, lastReply, signal);
  emit({ type: "classified", classification });

  const fast = fastPath(classification, message, who);
  if (fast) return { ...fast, classification, steps: [], memo: "" };

  // Модели показываем инструменты нужных разделов. Вызвать она может и другой —
  // проверки у него те же, так что запрета нет
  const tools = pickTools(classification, who, path);
  const messages: Message[] = [
    { role: "system", content: await systemPrompt(who, classification, tools, path, auto) },
    ...history.slice(-12).map(t => ({
      role: t.role,
      content: t.role === "assistant" && t.memo ? `${t.content}\n[Данные: ${t.memo}]` : t.content,
    })),
    { role: "user", content: message },
  ];

  const steps: Step[] = [];
  const navigate: Nav[] = [];
  const proposals: Proposal[] = [];
  const memo: string[] = [];
  const seen = new Set<string>();
  let reply = "";
  let suggestions: string[] = [];
  let fixRounds = 0;
  let errors: string[] = [];
  let next = "";
  let autoActions = 0;
  const rounds = auto ? MAX_ROUNDS_AUTO : MAX_ROUNDS;

  emit({ type: "status", text: "Думаю…" });
  for (let round = 0; round < rounds; round++) {
    const raw = await askAI(messages, true, undefined, { temperature: 0.2, maxTokens: 2000, timeoutMs: 60000, signal });
    const turn = parseTurn(raw);
    if (!turn) {
      // Не JSON — показываем как есть: это всё равно ответ сотруднику
      reply = raw.trim() || "Не получилось сформулировать ответ — попробуйте переспросить.";
      break;
    }
    messages.push({ role: "assistant", content: raw });
    if (turn.suggestions.length) suggestions = turn.suggestions;
    next = turn.next;

    const reads = turn.calls.filter(c => toolByName(c.tool)?.kind === "read");
    if (reads.length) {
      const results: string[] = [];
      const ran: unknown[] = [];
      for (const call of reads.slice(0, 6)) {
        const tool = toolByName(call.tool)!;
        const args = (call.args ?? {}) as Record<string, unknown>;
        const label = stepLabel(tool.name, args);
        emit({ type: "status", text: `${label}…` });
        const denied = tool.deny?.(who) ?? null;
        const parsed = tool.schema.safeParse(args);
        let out: unknown;
        if (denied) out = { error: denied };
        else if (!parsed.success) out = { error: `Неверные аргументы: ${parsed.error.issues.map(i => `${i.path.join(".") || "args"} — ${i.message}`).join("; ")}` };
        else {
          try { out = await (tool as Extract<Tool, { kind: "read" }>).run(parsed.data, who); }
          catch (e) { console.error(`[assistant] ${tool.name}:`, e); out = { error: "Инструмент упал — попробуйте иначе" }; }
        }
        const ok = !(out && typeof out === "object" && "error" in (out as object));
        const step = { tool: tool.name, label, ok };
        steps.push(step);
        emit({ type: "step", step });
        ran.push(out);
        results.push(`${tool.name} ${JSON.stringify(args)} →\n${json(out)}`);
      }
      memo.push(...collectMemo(ran));
      const postponed = turn.calls.length - reads.length;
      messages.push({
        role: "user",
        content: `РЕЗУЛЬТАТЫ ИНСТРУМЕНТОВ:\n${results.join("\n\n")}${postponed ? `\n\n(Остальные ${postponed} вызова в этом ответе не выполнены — сначала были данные. Повтори их, если они ещё нужны.)` : ""}\n\nПродолжай: нужен ещё поиск — снова calls с чтением; иначе — переходы/изменения и reply.`,
      });
      emit({ type: "status", text: "Думаю…" });
      continue;
    }

    errors = [];
    const executed: string[] = [];
    for (const call of turn.calls) {
      const tool = toolByName(call.tool);
      const key = `${call.tool}:${JSON.stringify(call.args)}`;
      if (seen.has(key)) continue;
      if (!tool) { errors.push(`${call.tool}: такого инструмента нет`); continue; }
      const denied = tool.deny?.(who);
      if (denied) { errors.push(`${tool.name}: ${denied}`); continue; }
      const parsed = tool.schema.safeParse(call.args ?? {});
      if (!parsed.success) {
        errors.push(`${tool.name}: ${parsed.error.issues.map(i => `${i.path.join(".") || "args"} — ${i.message}`).join("; ")}`);
        continue;
      }
      try {
        if (tool.kind === "nav") {
          const target = await tool.resolve(parsed.data, who);
          navigate.push(target);
          seen.add(key);
          steps.push({ tool: tool.name, label: `Открыл «${target.label}»`, ok: true });
        } else if (tool.kind === "write") {
          emit({ type: "status", text: "Проверяю данные…" });
          const prepared = await tool.prepare(parsed.data, who);
          if (typeof prepared === "string") { errors.push(`${tool.name}: ${prepared}`); continue; }
          seen.add(key);
          const proposal: Proposal = { ...prepared, id: randomUUID(), tool: tool.name, fields: await tool.fields(who) };
          const needsHuman = !auto || !!prepared.outward || !!prepared.confirm?.length || autoActions >= MAX_AUTO_ACTIONS;
          if (needsHuman) {
            proposals.push(proposal);
            const step = { tool: tool.name, label: `Ждёт вашего решения: ${prepared.title.toLowerCase()}`, ok: true };
            steps.push(step);
            emit({ type: "step", step });
            memo.push(`предложено ${tool.name}: ${prepared.title}${prepared.facts.length ? ` (${prepared.facts.map(f => f.value).join(", ")})` : ""}`);
            if (auto) executed.push(`${tool.name}: НЕ выполнено — ждёт подтверждения сотрудника (${[prepared.outward, ...(prepared.confirm ?? [])].filter(Boolean).join("; ") || "лимит действий за ход"})`);
            continue;
          }
          // Автопилот: выполняем сразу тем же путём, что и кнопка
          emit({ type: "status", text: `${prepared.title}…` });
          autoActions++;
          const result = await tool.exec(prepared.values, who);
          const step = { tool: tool.name, label: result.ok ? result.message : `Не вышло: ${prepared.title.toLowerCase()}`, ok: result.ok };
          steps.push(step);
          emit({ type: "step", step });
          if (!result.ok) {
            errors.push(`${tool.name}: ${result.message}`);
            seen.delete(key);
            continue;
          }
          proposals.push({ ...proposal, done: result });
          if (result.memo) memo.push(result.memo);
          executed.push(`${tool.name}: ВЫПОЛНЕНО — ${result.message}${result.memo ? ` (${result.memo})` : ""}`);
        }
      } catch (e) {
        console.error(`[assistant] ${call.tool}:`, e);
        errors.push(`${tool.name}: ${(e as Error).message}`);
      }
    }

    const didWork = executed.some(e => e.includes("ВЫПОЛНЕНО"));
    if (errors.length && fixRounds < MAX_FIX_ROUNDS && round < rounds - 1) {
      fixRounds++;
      emit({ type: "status", text: "Уточняю…" });
      messages.push({
        role: "user",
        content: `${executed.length ? `ИТОГ ДЕЙСТВИЙ:\n${executed.map(e => `— ${e}`).join("\n")}\n\n` : ""}ПРОВЕРКА НЕ ПРОШЛА:\n${errors.map(e => `— ${e}`).join("\n")}\n${proposals.length || navigate.length ? `Уже принято (не повторяй): ${[...proposals.map(p => p.title), ...navigate.map(n => `открыть ${n.label}`)].join("; ")}.\n` : ""}Исправь: найди нужные id через чтение, поправь формат — или спроси сотрудника, если данных нет.`,
      });
      continue;
    }
    // Автопилот сделал шаг — отдаём модели результат: поручение может быть не закончено
    if (auto && didWork && round < rounds - 1) {
      emit({ type: "status", text: "Думаю, что дальше…" });
      messages.push({
        role: "user",
        content: `ИТОГ ДЕЙСТВИЙ:\n${executed.map(e => `— ${e}`).join("\n")}\n\nПоручение выполнено целиком? Если нет — следующий шаг в calls (используй id из итога). Если да — "calls": [] и короткий итоговый reply со ссылками.`,
      });
      reply = turn.reply;
      continue;
    }
    reply = turn.reply;
    break;
  }

  if (errors.length && !reply) reply = `Не получилось: ${errors.join("; ")}`;
  const waiting = proposals.filter(p => !p.done);
  if (!reply) reply = waiting.length ? "Подготовил — проверьте и подтвердите." : proposals.length ? "Готово." : navigate.length ? "Открываю." : "Готово.";

  const top = classification.sections[0]?.key;
  return {
    reply, classification, navigate, proposals, steps,
    memo: [...new Set(memo)].slice(0, 30).join("; "),
    suggestions: suggestions.length ? suggestions : waiting.length ? [] : (top && SUGGESTIONS[top]) || [],
    fast: false,
    // Продолжение имеет смысл, только если есть что подтверждать
    next: waiting.length && next ? next : undefined,
  };
}

/** Короткая сводка для журнала сервера */
export const logLine = (who: Who, message: string, r: AssistantReply) =>
  `[assistant] ${who.email} «${message.slice(0, 80)}» → ${r.classification.intent}/${r.classification.sections[0]?.key ?? "-"} ${r.fast ? "fast" : `${r.steps.length} шагов, сделано ${r.proposals.filter(p => p.done).length}, ждёт ${r.proposals.filter(p => !p.done).length}`} (${r.classification.source} ${r.classification.ms}мс)`;
