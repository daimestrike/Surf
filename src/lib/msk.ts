/**
 * Работа с московским временем.
 *
 * В БД всё хранится в UTC. Пользователи (админы и резиденты) думают в МСК,
 * поэтому ввод из формы трактуем как МСК, а вывод форматируем в МСК явно —
 * иначе результат зависит от таймзоны процесса: сервер работает в UTC,
 * машина разработчика — в Europe/Moscow.
 */

export const MSK_TZ = "Europe/Moscow";
export const MSK_OFFSET_MS = 3 * 60 * 60 * 1000;

/** Компоненты московского времени для момента d (не зависит от TZ процесса) */
export function mskParts(d: Date) {
  const m = new Date(d.getTime() + MSK_OFFSET_MS);
  return {
    year: m.getUTCFullYear(),
    month: m.getUTCMonth(),
    day: m.getUTCDate(),
    dow: m.getUTCDay(),
    hours: m.getUTCHours(),
    minutes: m.getUTCMinutes(),
  };
}

/** Собирает UTC-момент из компонентов московского времени */
export function mskToUtc(year: number, month: number, day: number, hours: number, minutes: number): Date {
  return new Date(Date.UTC(year, month, day, hours, minutes, 0, 0) - MSK_OFFSET_MS);
}

/** parseInt с честной обработкой нуля: "0" — валидное значение, а не повод взять fallback */
export function num(v: string | undefined, fallback: number): number {
  const n = parseInt(v ?? "", 10);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Строка из <input type="datetime-local"> ("2026-06-10T12:00") — это московское
 * время без указания зоны. Возвращает соответствующий момент в UTC.
 */
export function parseMskInput(s: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(s.trim());
  if (!m) return new Date(s); // строка уже с таймзоной — доверяем ей
  return mskToUtc(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
}

/**
 * Обратное преобразование: момент → строка для <input type="datetime-local">
 * в московском времени ("2026-06-10T12:00").
 */
export function toMskInputValue(d: Date | string): string {
  const p = mskParts(new Date(d));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${p.year}-${pad(p.month + 1)}-${pad(p.day)}T${pad(p.hours)}:${pad(p.minutes)}`;
}

/**
 * Дата и время в МСК для показа человеку (бот, анонсы, контекст для ИИ).
 * Результат не зависит от таймзоны процесса — на сервере он UTC.
 * Ненужные поля отключаются передачей undefined: formatMsk(d, { year: undefined }).
 */
export function formatMsk(d: Date | string, opts: Intl.DateTimeFormatOptions = {}): string {
  return new Date(d).toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    ...opts,
    timeZone: MSK_TZ,
  });
}

/**
 * Дата из панели: либо строка datetime-local в МСК, либо ISO с зоной.
 * ISO нельзя отдавать parseMskInput — его регулярка схватит начало строки
 * и посчитает UTC московским временем.
 */
export function parseDateInput(v: unknown): Date | null {
  if (v === null || v === undefined || v === "") return null;
  const s = String(v).trim();
  const d = /(Z|[+-]\d{2}:?\d{2})$/.test(s) ? new Date(s) : parseMskInput(s);
  return isNaN(d.getTime()) ? null : d;
}
