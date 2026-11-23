import { prisma } from "./prisma";

/**
 * Ловля заявок в чатах: бот-ловец сидит в группах и молча превращает
 * интерес к клубу в заявку воронки. В группу ничего не пишет.
 *
 * Заявка заводится на бота продаж, если он есть: человек, которого поймали в
 * чате и который потом сам напишет боту продаж, продолжит ту же карточку, а не
 * появится в «Новых» второй раз.
 */

export type CatchReason = "ai" | "mention" | "join_request";

export const CATCH_REASON_LABEL: Record<CatchReason, string> = {
  ai: "интерес к клубу",
  mention: "обращение к боту",
  join_request: "запрос на вступление в группу",
};

/** Короче этого — «спасибо», «+», «ок»: интереса там не бывает, ИИ не зовём */
export const MIN_TEXT_FOR_AI = 12;
const MAX_STORED_TEXT = 1000;

/** Ссылка на сообщение. У обычных (не супер-) групп ссылок нет — вернём null */
export function messageLink(chat: { id: number | string; type: string; username?: string }, messageId?: number): string | null {
  if (!messageId) return null;
  if (chat.username) return `https://t.me/${chat.username}/${messageId}`;
  const id = String(chat.id);
  if (chat.type === "supergroup" && id.startsWith("-100")) return `https://t.me/c/${id.slice(4)}/${messageId}`;
  return null;
}

// ── Распознавание интереса ─────────────────────────────────────────────────────
//
// Сперва классификатор Timeweb SystemOne (jev-1.13.0), как у ассистента панели:
// один вопрос «что это за сообщение» с готовыми классами. Отвечает быстро и
// стоит копейки. Большая модель нужна только там, где классификатор сомневается
// или недоступен, — это единицы сообщений.

const JEV_ENDPOINT = "https://api.timeweb.ai/v1/systemone";
const JEV_MODEL = "jev-1.13.0";
const JEV_TIMEOUT_MS = 8000;

/** Классы сообщения из чата. Первые три — интерес, который клуб может закрыть */
export const MESSAGE_KINDS = {
  join_club: "Сам хочет вступить в клуб или бизнес-сообщество, узнать условия, стоимость, как попасть",
  event: "Сам хочет прийти на встречу, мероприятие, нетворкинг; спрашивает, когда ближайшие",
  network: "Сам ищет окружение предпринимателей, партнёров, наставника, единомышленников",
  ads: "Реклама или продажа своих услуг, вакансия, анонс, новость, ссылка на канал",
  chatter: "Болтовня, приветствие, шутка, благодарность, ответ другому без своего запроса",
  other: "Вопрос или просьба не про клуб, не про встречи и не про бизнес-окружение",
} as const;

export type MessageKind = keyof typeof MESSAGE_KINDS;

const LEAD_KINDS: MessageKind[] = ["join_club", "event", "network"];

/** Короткая причина для менеджера: почему это заявка */
export const KIND_REASON: Partial<Record<MessageKind, string>> = {
  join_club: "хочет в клуб",
  event: "хочет на встречу",
  network: "ищет бизнес-окружение",
};

/** Вероятность интереса не ниже — заявка; не выше — точно нет; между — спросить большую модель */
export const LEAD_SURE = 0.7;
export const LEAD_NO = 0.3;

export interface JevVerdict {
  kind: MessageKind;
  /** Сумма вероятностей «интересных» классов */
  leadP: number;
  /** Вероятность, что это реклама — для чистки чатов */
  adsP: number;
}

/** Классификатор. null — недоступен (нет ключа, сбой, таймаут) */
export async function classifyByJev(text: string): Promise<JevVerdict | null> {
  const key = process.env.TIMEWEB_AI_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch(JEV_ENDPOINT, {
      method: "POST",
      signal: AbortSignal.timeout(JEV_TIMEOUT_MS),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: JEV_MODEL,
        state: `Сообщение из общего чата предпринимателей. Клуб «Квантум» ищет тех, кто сам проявляет интерес к клубу.\n\n${text.slice(0, 1500)}`,
        questions: {
          kind: { type: "choice", instructions: "Что это за сообщение? Интерес считай, только если автор хочет этого сам.", criteria: MESSAGE_KINDS },
        },
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const answer = (await res.json())?.answers?.kind as { choice?: string; probabilities?: Record<string, unknown> } | undefined;
    if (!answer?.choice || !(answer.choice in MESSAGE_KINDS)) throw new Error("нет ответа");
    const probs = answer.probabilities ?? {};
    const leadP = LEAD_KINDS.reduce((s, k) => s + (typeof probs[k] === "number" ? (probs[k] as number) : 0), 0);
    const adsP = typeof probs.ads === "number" ? (probs.ads as number) : answer.choice === "ads" ? 1 : 0;
    return { kind: answer.choice as MessageKind, leadP: Math.min(1, leadP), adsP: Math.min(1, adsP) };
  } catch (e) {
    console.error("[catcher] классификатор недоступен:", (e as Error).message);
    return null;
  }
}

const CLASSIFY_PROMPT = `Ты помогаешь менеджеру бизнес-клуба предпринимателей «Квантум» находить потенциальных участников в общих чатах.
Тебе дают одно сообщение из группы. Ответь JSON: {"lead": true|false, "reason": "до 8 слов, почему"}.
lead = true, только если автор сам проявляет интерес, который клуб может закрыть:
- хочет вступить в клуб или узнать условия, стоимость, как попасть;
- хочет прийти на мероприятие клуба, спрашивает о встречах, нетворкинге;
- ищет окружение предпринимателей, партнёров, наставника, бизнес-сообщество.
lead = false: болтовня, приветствия, шутки, реклама и продажа своих услуг, вакансии, новости, ответы другим без своего интереса, вопросы не про клуб.
Сомневаешься — false.`;

export type AskFn = (messages: Array<{ role: "system" | "user"; content: string }>) => Promise<string>;

/** Большая модель решает, интерес ли это. Любой сбой — не заявка: лучше пропустить, чем засыпать менеджера */
export async function classifyInterest(text: string, ask: AskFn): Promise<{ lead: boolean; reason: string }> {
  try {
    const raw = await ask([
      { role: "system", content: CLASSIFY_PROMPT },
      { role: "user", content: text.slice(0, 1500) },
    ]);
    const json = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
    return { lead: json.lead === true, reason: String(json.reason ?? "").slice(0, 120) };
  } catch {
    return { lead: false, reason: "" };
  }
}

/**
 * Итог: сперва классификатор, большая модель — только если он сомневается или
 * недоступен. via — кто решил, для логов.
 */
export async function detectInterest(text: string, ask: AskFn): Promise<{ lead: boolean; reason: string; via: "jev" | "llm" }> {
  const jev = await classifyByJev(text);
  if (jev && jev.leadP >= LEAD_SURE) {
    const kind = LEAD_KINDS.includes(jev.kind) ? jev.kind : "join_club";
    return { lead: true, reason: KIND_REASON[kind] ?? "", via: "jev" };
  }
  if (jev && jev.leadP <= LEAD_NO) return { lead: false, reason: MESSAGE_KINDS[jev.kind], via: "jev" };
  return { ...(await classifyInterest(text, ask)), via: "llm" };
}

/** Куда заводить заявку: бот продаж, а если его нет — сам ловец */
export async function leadBotId(catcherBotId: string): Promise<string> {
  const sales = await prisma.bot.findFirst({
    where: { enabled: true, modules: { contains: '"sales"' } },
    orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    select: { id: true },
  });
  return sales?.id ?? catcherBotId;
}

/** Нужно ли вообще разбирать сообщение этого человека: резиденты, сотрудники и уже открытые заявки — мимо */
export async function shouldConsider(telegramId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { telegramId }, select: { isStaff: true, stage: true } });
  if (user && (user.isStaff || user.stage !== "left")) return false;
  const open = await prisma.lead.findFirst({
    where: { telegramId, status: { notIn: ["paid", "rejected"] } },
    select: { id: true },
  });
  return !open;
}

export interface CatchInput {
  catcherBotId: string;
  from: { id: number; username?: string; first_name?: string; last_name?: string };
  chat: { title: string; link: string | null };
  text: string;
  reason: CatchReason;
  aiReason?: string;
}

/**
 * Заводит заявку или возвращает старую отказную к жизни. null — заводить не
 * нужно: человек уже резидент, сотрудник или его заявка и так открыта.
 */
export async function catchLead(input: CatchInput) {
  const telegramId = String(input.from.id);
  if (!(await shouldConsider(telegramId))) return null;

  const botId = await leadBotId(input.catcherBotId);
  const chatFields = {
    chatTitle: input.chat.title.slice(0, 200),
    chatMessage: input.text.slice(0, MAX_STORED_TEXT) || null,
    chatLink: input.chat.link,
    catchReason: input.reason,
    source: `чат «${input.chat.title.slice(0, 80)}»`,
  };
  const person = {
    username: input.from.username ?? null,
    firstName: input.from.first_name || "Без имени",
    lastName: input.from.last_name ?? null,
  };

  const where = { botId_telegramId: { botId, telegramId } };
  const existing = await prisma.lead.findUnique({ where });
  if (existing) {
    // Отказ или оплаченная заявка у этого бота уже была — снова в «Новые»,
    // с пометкой в заметках, что человек вернулся
    const note = `${new Date().toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" })}: снова проявил интерес в чате «${input.chat.title}»`;
    const lead = await prisma.lead.update({
      where,
      data: {
        ...person, ...chatFields, status: "new", stageChangedAt: new Date(), rejectReason: null,
        notes: existing.notes ? `${existing.notes}\n${note}` : note,
      },
    });
    return { lead, created: false };
  }

  const lead = await prisma.lead.create({
    data: { botId, telegramId, ...person, ...chatFields, status: "new", stageChangedAt: new Date() },
  });
  return { lead, created: true };
}

const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Уведомление менеджеру о пойманной заявке */
export function catchNotice(lead: {
  firstName: string; lastName: string | null; username: string | null;
  chatTitle: string | null; chatMessage: string | null; chatLink: string | null; catchReason: string | null;
}, aiReason?: string, revived = false): string {
  const name = `${lead.firstName}${lead.lastName ? " " + lead.lastName : ""}`;
  const why = CATCH_REASON_LABEL[lead.catchReason as CatchReason] ?? "заявка";
  const quote = lead.chatMessage ? `\n💬 «${esc(lead.chatMessage.slice(0, 400))}${lead.chatMessage.length > 400 ? "…" : ""}»\n` : "\n";
  return (
    `🧲 <b>${revived ? "Снова заявка" : "Заявка"} из чата «${esc(lead.chatTitle ?? "")}»</b>\n\n` +
    `👤 <b>${esc(name)}</b>${lead.username ? ` @${esc(lead.username)}` : ""}\n` +
    quote +
    `\nПочему: ${esc(why)}${aiReason ? ` — ${esc(aiReason)}` : ""}\n` +
    (lead.chatLink ? `<a href="${esc(lead.chatLink)}">Открыть сообщение</a>\n` : "") +
    `\nЗаявка в панели: Воронка → «Новые». В группу бот ничего не писал.`
  );
}
