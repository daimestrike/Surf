import { prisma } from "./prisma";
import { Markup } from "telegraf";

/**
 * Настройка кнопок главного меню бота.
 *
 * Важная тонкость: клавиатура в Telegram живёт на стороне клиента, пока бот не
 * пришлёт новую. Поэтому после переименования у части резидентов ещё какое-то
 * время будет старая кнопка — совпадение проверяем и по названию из настроек,
 * и по названию по умолчанию, иначе такие нажатия начнут проваливаться в ИИ.
 */

export const MENU_KEYS = ["events", "coffee", "find", "photos", "knowledge", "manager"] as const;
export type MenuKey = (typeof MENU_KEYS)[number];

export interface MenuItem {
  key: MenuKey;
  label: string;
  enabled: boolean;
}

/** Что делает каждая кнопка — показывается админу в настройках */
export const MENU_DESCRIPTION: Record<MenuKey, string> = {
  events: "Список ближайших мероприятий с записью",
  coffee: "Заявка на Квантум Кофе — уведомление уходит менеджеру",
  find: "Поиск резидентов по сфере, задаче или опыту. Знакомит менеджер — контакты в поиске не показываются",
  photos: "Фотоотчёты с прошедших мероприятий",
  knowledge: "База знаний по разделам",
  manager: "Запрос на связь с менеджером — диалог помечается как ждущий ответа",
};

export const DEFAULT_MENU: MenuItem[] = [
  { key: "events", label: "🗓 Мероприятия", enabled: true },
  { key: "coffee", label: "☕ Квантум Кофе", enabled: true },
  { key: "find", label: "🔎 Найти резидента", enabled: true },
  { key: "photos", label: "📷 Фотки", enabled: true },
  { key: "knowledge", label: "📚 База знаний", enabled: true },
  { key: "manager", label: "📞 Связаться с менеджером", enabled: true },
];

const DEFAULT_LABEL = Object.fromEntries(DEFAULT_MENU.map(i => [i.key, i.label])) as Record<MenuKey, string>;

/**
 * Прежние подписи кнопок. Клавиатура в Telegram живёт на стороне клиента: после
 * переименования часть резидентов ещё какое-то время жмёт старую кнопку, и без
 * этого списка такое нажатие проваливалось в обычный ответ ИИ.
 */
const LEGACY_LABELS: Partial<Record<MenuKey, string[]>> = {
  coffee: ["☕ Quantum coffee", "☕ Quantum Coffee", "Quantum coffee", "Quantum Coffee"],
};

/**
 * Разбирает сохранённую настройку. Всегда возвращает полный набор кнопок:
 * недостающие добираются значениями по умолчанию, лишние отбрасываются —
 * так добавление новой кнопки в коде не ломает уже сохранённую настройку.
 */
export function parseMenu(raw: string | null | undefined): MenuItem[] {
  let stored: unknown = [];
  try {
    stored = raw ? JSON.parse(raw) : [];
  } catch {
    stored = [];
  }
  if (!Array.isArray(stored)) stored = [];

  const byKey = new Map<MenuKey, MenuItem>();
  for (const item of stored as Partial<MenuItem>[]) {
    const key = item?.key as MenuKey;
    if (!MENU_KEYS.includes(key) || byKey.has(key)) continue;
    const label = String(item?.label ?? "").trim();
    byKey.set(key, {
      key,
      label: label || DEFAULT_LABEL[key],
      enabled: item?.enabled !== false,
    });
  }

  // Порядок берём из сохранённого, хвост добираем дефолтами
  const ordered: MenuItem[] = [];
  for (const item of stored as Partial<MenuItem>[]) {
    const key = item?.key as MenuKey;
    const found = byKey.get(key);
    if (found && !ordered.includes(found)) ordered.push(found);
  }
  for (const def of DEFAULT_MENU) {
    if (!byKey.has(def.key)) ordered.push({ ...def });
  }
  return ordered;
}

export function serializeMenu(items: MenuItem[]): string {
  return JSON.stringify(items.map(i => ({ key: i.key, label: i.label, enabled: i.enabled })));
}

// Меню нужно и синхронно (совпадение нажатой кнопки проверяется до любого await
// в триггере Telegraf), поэтому держим снимок в памяти и обновляем его по таймеру.
// Снимок свой у каждого бота: в одном процессе их несколько, и кнопки у них разные.
const CACHE_TTL_MS = 15_000;
const snapshots = new Map<string, { items: MenuItem[]; loadedAt: number }>();
const refreshTimers = new Map<string, NodeJS.Timeout>();

async function refresh(botId: string): Promise<MenuItem[]> {
  try {
    const bot = await prisma.bot.findUnique({ where: { id: botId } });
    const items = parseMenu(bot?.botMenu);
    snapshots.set(botId, { items, loadedAt: Date.now() });
    return items;
  } catch {
    // База недоступна — остаёмся на последнем известном меню, бот не должен из-за этого молчать
    return snapshots.get(botId)?.items ?? DEFAULT_MENU;
  }
}

export async function getMenu(botId: string): Promise<MenuItem[]> {
  const cached = snapshots.get(botId);
  if (cached && Date.now() - cached.loadedAt < CACHE_TTL_MS) return cached.items;
  return refresh(botId);
}

/** Последнее известное меню без обращения к базе */
export function getMenuSync(botId: string): MenuItem[] {
  return snapshots.get(botId)?.items ?? DEFAULT_MENU;
}

/**
 * Загружает меню и держит его свежим. Вызывается процессом бота при старте —
 * так нажатие кнопки распознаётся даже до первого ответа.
 */
export function primeMenuCache(botId: string) {
  refresh(botId).catch(() => {});
  if (!refreshTimers.has(botId)) {
    const timer = setInterval(() => { refresh(botId).catch(() => {}); }, CACHE_TTL_MS);
    timer.unref?.();
    refreshTimers.set(botId, timer);
  }
}

/** Сбрасывает кэш в текущем процессе (в других он истечёт сам) */
export function resetMenuCache(botId?: string) {
  if (botId) snapshots.delete(botId);
  else snapshots.clear();
}

/** Клавиатура главного меню: по две кнопки в ряд, скрытые не показываются */
export async function buildMainMenu(botId: string) {
  const visible = (await getMenu(botId)).filter(i => i.enabled && i.label.trim());
  if (visible.length === 0) return Markup.removeKeyboard();

  const rows: string[][] = [];
  for (let i = 0; i < visible.length; i += 2) {
    rows.push(visible.slice(i, i + 2).map(v => v.label));
  }
  return Markup.keyboard(rows).resize();
}

/**
 * Совпадает ли текст с кнопкой. Помимо текущего названия принимаем название
 * по умолчанию — у резидентов может остаться старая клавиатура.
 * Отключённая кнопка не срабатывает: нажатие уйдёт в обычную обработку ИИ.
 */
export function menuMatchSync(botId: string, key: MenuKey, text: string): boolean {
  const value = String(text ?? "").trim();
  if (!value) return false;

  const item = getMenuSync(botId).find(i => i.key === key);
  if (!item || !item.enabled) return false;

  return value === item.label.trim()
    || value === DEFAULT_LABEL[key]
    || (LEGACY_LABELS[key] ?? []).includes(value);
}
