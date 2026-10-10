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

/** Что вписали в единое поле «Контакт» */
export type Contact =
  | { kind: "none" }
  | { kind: "phone"; value: string }
  | { kind: "username"; value: string }
  | { kind: "unknown"; value: string };

/**
 * Один контакт из одного поля: телефон, @ник или ссылка t.me/ник.
 *
 * При быстром добавлении менеджеру не нужно решать, в какую графу что
 * вписать: обычно под рукой что-то одно — номер из звонка или ник из чата.
 * Telegram ID сюда не попадает: это тоже цифры, и с телефоном его не
 * различить, а подставляет его сам бот по ссылке-приглашению.
 */
export function parseContact(raw: unknown): Contact {
  const s = String(raw ?? "").trim();
  if (!s) return { kind: "none" };

  const link = /^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/@?([A-Za-z][A-Za-z0-9_]{3,31})\/?$/i.exec(s);
  if (link) return { kind: "username", value: link[1] };
  // Ник в Telegram — от 5 символов, начинается с буквы
  if (/^@?[A-Za-z][A-Za-z0-9_]{3,31}$/.test(s)) return { kind: "username", value: s.replace(/^@/, "") };

  if (/^[+\d\s().-]+$/.test(s)) {
    const digits = s.replace(/\D/g, "");
    if (digits.length >= 10 && digits.length <= 15) return { kind: "phone", value: s };
  }
  return { kind: "unknown", value: s };
}
