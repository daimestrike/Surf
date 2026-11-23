import { classifyByJev, type AskFn } from "./lead-catch";

/**
 * Чистка рекламы в чатах ботом-ловцом.
 *
 * Включается отдельно для каждого чата: без галочки «Удалять рекламу» бот в
 * чате ничего не трогает. Порядок проверки:
 *   1. Админы чата, сотрудники и действующие резиденты — мимо.
 *   2. Стоп-слова из настроек чата — удаляем сразу, без ИИ.
 *   3. Подозрительное (ссылка, @канал, телефон, пересылка, длинный текст) —
 *      спрашиваем классификатор, реклама ли это. Без признаков ИИ не зовём:
 *      «всем привет» рекламой не бывает, а платить за каждое сообщение незачем.
 *
 * Здесь — только то, что не трогает Telegram и базу: так это проверяется тестами.
 */

export type IncidentKind = "ads" | "stopword";
export type IncidentAction = "deleted" | "failed" | "kept";

export const INCIDENT_KIND_LABEL: Record<IncidentKind | "link", string> = {
  ads: "реклама",
  stopword: "стоп-слово",
  link: "ссылка",
};

/** Сколько нарушений за сутки — повод предложить менеджеру заблокировать человека */
export const REPEAT_OFFENDER = 3;

const normalize = (s: string) => s.toLowerCase().replace(/ё/g, "е");

/** «казино, ставки\nкрипта» → ["казино", "ставки", "крипта"]. Пустое и повторы — мимо */
export function parseStopWords(raw: string | null | undefined): string[] {
  const words = String(raw ?? "")
    .split(/[,;\n]+/)
    .map(w => normalize(w.trim()).replace(/\s+/g, " "))
    .filter(w => w.length >= 2);
  return [...new Set(words)].slice(0, 200);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Первое найденное стоп-слово. Слово ищется целиком: «ставки» не сработает на
 * «доставки». Звёздочка в конце — любое окончание: «казин*» поймает «казино».
 */
export function findStopWord(text: string, words: string[]): string | null {
  if (!words.length || !text) return null;
  const hay = normalize(text);
  for (const w of words) {
    const stem = w.endsWith("*");
    const body = escapeRe(stem ? w.slice(0, -1) : w).replace(/ /g, "\\s+");
    if (!body) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${body}${stem ? "[\\p{L}\\p{N}]*" : ""}(?![\\p{L}\\p{N}])`, "u");
    if (re.test(hay)) return w;
  }
  return null;
}

export interface MessageShape {
  text: string;
  /** Типы разметки Telegram: url, text_link, mention, phone_number… */
  entityTypes: string[];
  /** Переслано из канала или от другого человека */
  forwarded: boolean;
  /** Под сообщением кнопки — так выглядят посты рекламных ботов */
  hasButtons: boolean;
}

/** Длиннее этого — «простыня», похожая на объявление */
export const LONG_TEXT = 350;

/** Признаки, по которым сообщение стоит показать классификатору */
export function suspicionSignals(m: MessageShape): string[] {
  const signals: string[] = [];
  const types = new Set(m.entityTypes);
  const text = m.text ?? "";
  if (types.has("url") || types.has("text_link") || /\bhttps?:\/\/|\bt\.me\/|\bwww\.\S/i.test(text)) signals.push("ссылка");
  if (types.has("mention") || /(^|\s)@[a-z][a-z0-9_]{4,}/i.test(text)) signals.push("@упоминание");
  if (types.has("phone_number") || /(?:\+7|\b8)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}\b/.test(text)) signals.push("телефон");
  if (m.forwarded) signals.push("пересылка");
  if (m.hasButtons) signals.push("кнопки");
  if (text.length >= LONG_TEXT) signals.push("длинный текст");
  return signals;
}

/** Классификатор уверен, что реклама — удаляем; уверен, что нет — оставляем; между — большая модель */
export const ADS_SURE = 0.75;
export const ADS_NO = 0.35;

const ADS_PROMPT = `Ты модератор общего чата предпринимателей. Тебе дают одно сообщение.
Ответь JSON: {"ads": true|false, "reason": "до 8 слов, почему"}.
ads = true: реклама своих или чужих услуг и товаров, продажа, приглашение в канал или чат, вакансия, заработок, крипта, ставки, спам-рассылка.
ads = false: вопрос, обсуждение, совет, ответ другому, просьба порекомендовать, рассказ о своём опыте, шутка.
Сомневаешься — false: удалить живое сообщение хуже, чем пропустить рекламу.`;

/** Большая модель решает, реклама ли это. Любой сбой — не реклама */
export async function classifyAdsByLlm(text: string, ask: AskFn): Promise<{ ads: boolean; reason: string }> {
  try {
    const raw = await ask([
      { role: "system", content: ADS_PROMPT },
      { role: "user", content: text.slice(0, 1500) },
    ]);
    const json = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
    return { ads: json.ads === true, reason: String(json.reason ?? "").slice(0, 120) };
  } catch {
    return { ads: false, reason: "" };
  }
}

/** Итог по рекламе: сперва дешёвый классификатор, большая модель — если он сомневается или недоступен */
export async function detectAds(text: string, ask: AskFn): Promise<{ ads: boolean; reason: string; via: "jev" | "llm" }> {
  const jev = await classifyByJev(text);
  if (jev && jev.adsP >= ADS_SURE) return { ads: true, reason: "похоже на рекламу", via: "jev" };
  if (jev && jev.adsP <= ADS_NO) return { ads: false, reason: "", via: "jev" };
  return { ...(await classifyAdsByLlm(text, ask)), via: "llm" };
}

const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Уведомление менеджеру об удалённом сообщении */
export function incidentNotice(i: {
  chatTitle: string; userName: string; username?: string | null; userId: string;
  kind: IncidentKind; action: IncidentAction; text: string; reason: string; count: number;
}): string {
  const head = i.action === "deleted" ? "🧹 <b>Удалил сообщение</b>"
    : i.action === "failed" ? "⚠️ <b>Не смог удалить сообщение</b>"
    : "👀 <b>Подозрительное сообщение</b>";
  const quote = i.text ? `\n💬 «${esc(i.text.slice(0, 300))}${i.text.length > 300 ? "…" : ""}»\n` : "\n";
  return (
    `${head} в чате «${esc(i.chatTitle)}»\n\n` +
    `👤 <b>${esc(i.userName)}</b>${i.username ? ` @${esc(i.username)}` : ""} · ID <code>${esc(i.userId)}</code>\n` +
    quote +
    `\nПочему: ${INCIDENT_KIND_LABEL[i.kind]}${i.reason ? ` — ${esc(i.reason)}` : ""}` +
    (i.action === "failed" ? `\n\nУ бота нет права удалять сообщения — дайте его в настройках администраторов чата.` : "") +
    (i.count >= REPEAT_OFFENDER ? `\n\n🔁 Это уже ${i.count}-е нарушение за сутки.` : "")
  );
}

/** Короткое сообщение в чат после удаления. Само исчезает через минуту */
export function chatNotice(userName: string, kind: IncidentKind, hasRules: boolean): string {
  const why = kind === "stopword" ? "запрещённые в чате слова" : "реклама в чате запрещена";
  return `🧹 Удалил сообщение ${esc(userName)}: ${why}.${hasRules ? " Правила чата — /rules" : ""}`;
}

/** Приветствие новичков с правилами */
export function rulesGreeting(names: string[], rules: string): string {
  const who = names.length ? names.map(esc).join(", ") : "";
  return `👋 ${who ? `${who}, добро пожаловать!` : "Добро пожаловать!"}\n\n📋 <b>Правила чата</b>\n${esc(rules)}`;
}

/** Правила по /rules и при публикации из панели */
export const rulesMessage = (rules: string) => `📋 <b>Правила чата</b>\n\n${esc(rules)}`;

/** Правила длиннее этого Telegram не примет одним сообщением (с запасом на заголовок) */
export const MAX_RULES = 3500;
