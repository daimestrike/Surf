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
 * День из <input type="date"> ("2026-03-15") → полдень этого дня по МСК.
 * Полдень, а не полночь: так дата не уползает на сутки ни в одном поясе.
 * Пусто — null, мусор — false (чтобы отличить «не указали» от «указали криво»).
 */
export function parseDayInput(v: unknown): Date | null | false {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = mskToUtc(+m[1], +m[2] - 1, +m[3], 12, 0);
  // 2026-02-31 Date молча превратит в 3 марта — такую дату не принимаем
  const p = mskParts(d);
  return p.year === +m[1] && p.month === +m[2] - 1 && p.day === +m[3] ? d : false;
}

/** Сегодняшний день по МСК для <input type="date">: значение по умолчанию и верхняя граница */
export function todayDayInput(now: Date = new Date()): string {
  return toMskInputValue(now).slice(0, 10);
}

/** Момент → день для <input type="date"> по МСК */
export function toDayInput(d: Date | string | null | undefined): string {
  return d ? toMskInputValue(d).slice(0, 10) : "";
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
