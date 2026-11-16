/**
 * Разметка сообщений для Telegram.
 *
 * Telegram принимает лишь небольшой набор тегов и падает целиком (400 can't parse
 * entities) на незакрытом или незнакомом теге. Поэтому всё, что пишет менеджер,
 * прогоняется через этот санитайзер: на выходе — только разрешённые теги,
 * корректно закрытые, а любой посторонний символ экранирован.
 *
 * Один и тот же код работает и в браузере, и на сервере: разбор без DOM.
 */

/** Теги, которые понимает Telegram. Ключ — как пишут, значение — во что приводим. */
const ALLOWED: Record<string, string> = {
  b: "b", strong: "b",
  i: "i", em: "i",
  u: "u", ins: "u",
  s: "s", strike: "s", del: "s",
  code: "code",
  pre: "pre",
  blockquote: "blockquote",
  a: "a",
};

/** Теги, которые сами по себе означают перенос строки */
const BREAKS = new Set(["br", "p", "div", "li", "tr"]);

/** Экранирует текст, не ломая уже готовые сущности вроде &amp; или &#39; */
function escapeText(text: string): string {
  return text
    .replace(/&(?!(?:[a-zA-Z][a-zA-Z0-9]{1,8}|#\d{1,6}|#x[0-9a-fA-F]{1,6});)/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Ссылка, которую Telegram примет в href */
function safeHref(raw: string): string | null {
  const value = raw.trim().replace(/^["']|["']$/g, "");
  if (!value) return null;
  if (/^(https?:\/\/|tg:\/\/)/i.test(value)) {
    return value.replace(/&(?!amp;)/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "%3C").replace(/>/g, "%3E");
  }
  return null;
}

/**
 * Приводит произвольный HTML к тому, что безопасно отдать Telegram.
 * Незнакомые теги выбрасываются (их текст остаётся), незакрытые — закрываются.
 */
export function sanitizeTelegramHtml(input: string): string {
  const source = String(input ?? "");
  if (!source) return "";

  const out: string[] = [];
  const open: string[] = [];
  const tagRe = /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9]*)([^<>]*)>/g;

  let last = 0;
  let m: RegExpExecArray | null;

  const closeTag = (tag: string) => {
    const at = open.lastIndexOf(tag);
    if (at === -1) return; // закрывающий тег без открывающего — выбрасываем
    // Закрываем всё, что открылось внутри: перехлёст вида <b>..<i>..</b>..</i>
    // Telegram не понимает. Снимаем со стека и внутренние теги — иначе их
    // закрывающие пришли бы второй раз и сломали сообщение.
    for (let i = open.length - 1; i >= at; i--) out.push(`</${open[i]}>`);
    open.splice(at);
  };

  while ((m = tagRe.exec(source)) !== null) {
    out.push(escapeText(source.slice(last, m.index)));
    last = tagRe.lastIndex;

    const isClosing = m[1] === "/";
    const name = m[2].toLowerCase();
    const attrs = m[3] || "";
    const canonical = ALLOWED[name];

    if (!canonical) {
      // Незнакомый тег: сам по себе не переносится в сообщение, но <br> и блоки дают перенос
      if (BREAKS.has(name) && (!isClosing || name !== "br")) out.push("\n");
      continue;
    }

    if (isClosing) {
      closeTag(canonical);
      continue;
    }

    // Вложенность одинаковых тегов Telegram не понимает
    if (open.includes(canonical)) continue;

    if (canonical === "a") {
      const href = /href\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i.exec(attrs);
      const url = href ? safeHref(href[1]) : null;
      if (!url) continue; // ссылка без адреса — оставляем только текст
      out.push(`<a href="${url}">`);
    } else {
      out.push(`<${canonical}>`);
    }
    open.push(canonical);
  }

  out.push(escapeText(source.slice(last)));

  // Всё, что осталось открытым, закрываем — иначе Telegram отвергнет сообщение
  for (let i = open.length - 1; i >= 0; i--) out.push(`</${open[i]}>`);

  return out.join("").replace(/\n{3,}/g, "\n\n").trim();
}

/** Текст без разметки — для списков, превью и поиска */
export function htmlToPlain(input: string): string {
  return String(input ?? "")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\s*\/\s*(p|div|li|blockquote)\s*>/gi, "\n")
    .replace(/<[^<>]*>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Лимит Telegram на текст сообщения — 4096 символов, берём с запасом */
export const TG_TEXT_LIMIT = 4000;

/**
 * Длинное HTML-сообщение — в то, что Telegram примет. Резать HTML посередине
 * нельзя (оборванный тег — «can't parse entities»), поэтому длинное уходит
 * простым текстом, обрезанным с пометкой. Короткое — как есть.
 */
export function fitTelegramHtml(html: string, note = "сообщение обрезано"): { text: string; html: boolean } {
  if (html.length <= TG_TEXT_LIMIT) return { text: html, html: true };
  const plain = htmlToPlain(html);
  const tail = `\n\n… (${note})`;
  return { text: plain.length <= TG_TEXT_LIMIT ? plain : plain.slice(0, TG_TEXT_LIMIT - tail.length).trimEnd() + tail, html: false };
}

/** Все теги Telegram-HTML в куске закрыты — его можно отправить отдельным сообщением */
function balanced(chunk: string): boolean {
  const stack: string[] = [];
  for (const m of chunk.matchAll(/<\s*(\/?)\s*([a-z-]+)[^>]*>/gi)) {
    const [, close, tag] = m;
    const name = tag.toLowerCase();
    if (name === "br") continue;
    if (!close) stack.push(name);
    else if (stack.pop() !== name) return false;
  }
  return stack.length === 0;
}

/**
 * Длинное HTML-сообщение — несколькими сообщениями по границам строк, чтобы
 * ничего не потерять (сводка о продлениях со списком в полсотни человек).
 * null — разрезать честно нельзя (тег тянется через строки или одна строка
 * сама длиннее лимита); тогда остаётся fitTelegramHtml.
 */
export function splitTelegramHtml(html: string, limit = TG_TEXT_LIMIT): string[] | null {
  if (html.length <= limit) return [html];
  const chunks: string[] = [];
  let current = "";
  for (const line of html.split("\n")) {
    if (line.length > limit) return null;
    const next = current ? `${current}\n${line}` : line;
    if (next.length > limit) { chunks.push(current); current = line; }
    else current = next;
  }
  if (current) chunks.push(current);
  const parts = chunks.map(c => c.trim()).filter(Boolean);
  return parts.every(balanced) ? parts : null;
}

/** Есть ли в сообщении хоть что-то, кроме разметки и пробелов */
export function isEmptyHtml(input: string): boolean {
  return htmlToPlain(input).replace(/\s+/g, "") === "";
}
