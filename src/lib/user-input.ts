/** Нормализация полей резидента — одинаково для формы, импорта и бота. */

/** Убирает «@» и пробелы: в Telegram username хранится без собачки */
export function normalizeUsername(v: unknown): string | null {
  const s = String(v ?? "").trim().replace(/^@+/, "");
  return s || null;
}

/** Telegram ID — только цифры, без пробелов и лишних символов */
export function normalizeTelegramId(v: unknown): string | null {
  // Именно null, а не "": пустая строка — такое же значение, как любое другое,
  // и вторая карточка без ID падала на уникальном индексе. NULL в SQLite
  // уникальности не нарушает, а карточек без ID может быть сколько угодно
  const s = String(v ?? "").trim();
  return s || null;
}

/** Пустую строку превращаем в null, чтобы не плодить "" в базе */
export function emptyToNull(v: unknown): string | null {
  const s = String(v ?? "").trim();
  return s || null;
}

/**
 * Ссылка, которую можно отдать Telegram как url-кнопку.
 * Телеграм отвергает всё сообщение целиком, если URL кривой, поэтому проверяем заранее.
 */
export function isHttpUrl(v: unknown): boolean {
  const s = String(v ?? "").trim();
  if (!s) return false;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** Допустимые статусы резидента */
export function normalizeStatus(v: unknown): "active" | "blocked" | null {
  const s = String(v ?? "").trim().toLowerCase();
  if (s === "active" || s === "активен") return "active";
  if (s === "blocked" || s === "заблокирован" || s === "заблок.") return "blocked";
  return null;
}
