/**
 * Поиск по панели (Ctrl+K): одно поле — резиденты, заявки, мероприятия,
 * задачи, статьи, группы.
 *
 * Сравниваем в коде, а не в SQL: LIKE в SQLite не знает регистра кириллицы,
 * «иван» не находил «Иван». Записей сотни — это дёшево. Каждое слово запроса
 * должно найтись: «иван пет» находит Ивана Петрова, а не всех Иванов.
 */

export const norm = (s: string | null | undefined) =>
  (s ?? "").toLowerCase().replace(/ё/g, "е").replace(/@/g, "").replace(/\s+/g, " ").trim();

/**
 * Насколько запись подходит, или null. Выше — если слово с начала слова,
 * ещё выше — если с начала первого поля (имени)
 */
export function matchScore(query: string, fields: Array<string | null | undefined>, phoneDigits?: string | null): number | null {
  const q = norm(query);
  if (!q) return null;
  const hay = fields.map(norm).filter(Boolean);
  const all = hay.join(" ");
  const digits = query.replace(/\D/g, "");
  // Телефон: «900 123» и «+7 (900) 123» — одно и то же
  if (phoneDigits && digits.length >= 4 && digits.length === query.replace(/[\s()+-]/g, "").length) {
    const tail = digits.replace(/^[78](?=\d{10}$)/, "");
    if (phoneDigits.includes(tail)) return 60;
  }
  let score = 0;
  for (const token of q.split(" ")) {
    const at = all.indexOf(token);
    if (at < 0) return null;
    const wordStart = at === 0 || all[at - 1] === " ";
    score += wordStart ? 20 : 5;
  }
  if (hay[0]?.startsWith(q)) score += 50;
  return score;
}

export type ResultKind = "user" | "lead" | "event" | "task" | "article" | "group";

export interface SearchItem {
  kind: ResultKind;
  id: string;
  title: string;
  subtitle: string;
  /** Куда вести. У резидента и заявки — боковая карточка (openCard) */
  href?: string;
  score: number;
}

/** Лучшие n по убыванию совпадения */
export function top<T extends { score: number }>(items: Array<T | null>, n: number): T[] {
  return items.filter((x): x is T => x !== null).sort((a, b) => b.score - a.score).slice(0, n);
}
