/**
 * Кнопки под рассылкой.
 *
 * Раньше рассылка была только текстом: «записывайтесь» — а куда нажать, нет.
 * Теперь под сообщением сколько угодно кнопок (до шести), и у каждой своё
 * действие: ссылка наружу или действие бота клуба — открыть мероприятия,
 * записаться на конкретное, Квантум Кофе, связаться с менеджером, найти
 * резидента. Действие нажимается так же, как кнопка меню бота.
 *
 * В группе действия бота не сработают: бот там не отвечает. Поэтому в группу
 * кнопка уходит ссылкой t.me/бот?start=… — нажатие откроет личку с ботом,
 * и бот выполнит действие там.
 *
 * Без Prisma: модуль импортирует страница панели.
 */

export const BROADCAST_ACTIONS = [
  { action: "url", label: "Открыть ссылку", hint: "Сайт, канал, документ, форма", club: false },
  { action: "event", label: "Записаться на мероприятие", hint: "Карточка мероприятия с кнопкой записи", club: true },
  { action: "events", label: "Ближайшие мероприятия", hint: "Список, как по кнопке меню", club: true },
  { action: "coffee", label: "Квантум Кофе", hint: "Заявка на знакомство", club: true },
  { action: "manager", label: "Связаться с менеджером", hint: "Менеджеру уходит уведомление", club: true },
  { action: "find", label: "Найти резидента", hint: "Поиск по анкетам резидентов", club: true },
  { action: "knowledge", label: "База знаний", hint: "Разделы базы знаний", club: true },
  { action: "photos", label: "Фотоотчёты", hint: "Альбомы прошедших мероприятий", club: true },
] as const;

export type BroadcastAction = (typeof BROADCAST_ACTIONS)[number]["action"];
/** Действия, которые выполняет бот клуба — те же, что кнопки его меню */
export type MenuAction = Exclude<BroadcastAction, "url" | "event">;
export const MENU_ACTIONS = BROADCAST_ACTIONS.filter(a => a.action !== "url" && a.action !== "event").map(a => a.action) as MenuAction[];

export interface BroadcastButton {
  text: string;
  action: BroadcastAction;
  /** url — адрес, event — id мероприятия */
  target?: string;
}

export const MAX_BROADCAST_BUTTONS = 6;

export const actionInfo = (action: string) => BROADCAST_ACTIONS.find(a => a.action === action);

/** Разбор JSON из базы или запроса. Мусор отбрасывается, а не роняет рассылку */
export function parseBroadcastButtons(raw: unknown): BroadcastButton[] {
  let data: unknown = raw;
  if (typeof raw === "string") {
    try { data = JSON.parse(raw || "[]"); } catch { return []; }
  }
  if (!Array.isArray(data)) return [];
  return data
    .filter((b): b is BroadcastButton => !!b && typeof b === "object" && typeof b.text === "string" && !!actionInfo(b.action))
    .map(b => ({ text: b.text.trim(), action: b.action, ...(b.target ? { target: String(b.target).trim() } : {}) }))
    .filter(b => b.text)
    .slice(0, MAX_BROADCAST_BUTTONS);
}

/**
 * Проверка перед сохранением. `clubBot` — умеет ли выбранный бот действия
 * клуба: у бота продаж нет ни мероприятий, ни Кофе, кнопка ничего бы не сделала
 */
export function validateBroadcastButtons(buttons: BroadcastButton[], clubBot: boolean): string | null {
  if (buttons.length > MAX_BROADCAST_BUTTONS) return `Не больше ${MAX_BROADCAST_BUTTONS} кнопок`;
  for (const b of buttons) {
    if (b.text.length > 40) return `Слишком длинная подпись: «${b.text.slice(0, 20)}…» — Telegram обрежет`;
    const info = actionInfo(b.action)!;
    if (info.club && !clubBot) return `Кнопка «${b.text}»: «${info.label}» умеет только бот клуба — выберите его или сделайте кнопку ссылкой`;
    if (b.action === "url" && !/^https?:\/\/\S+$/i.test(b.target ?? "")) return `Кнопка «${b.text}»: ссылка должна начинаться с http:// или https://`;
    if (b.action === "event" && !b.target) return `Кнопка «${b.text}»: выберите мероприятие`;
  }
  return null;
}

type InlineButton = { text: string; url: string } | { text: string; callback_data: string };

/**
 * Клавиатура Telegram. В личке действие — нажатие в боте (callback). В группе
 * бот не отвечает, поэтому там — ссылка в личку с ботом: t.me/бот?start=…
 * Без username бота такую ссылку не собрать — кнопка действия в группу не уйдёт.
 */
export function broadcastKeyboard(buttons: BroadcastButton[], opts: { group: boolean; botUsername?: string | null }): { inline_keyboard: InlineButton[][] } | undefined {
  const rows: InlineButton[][] = [];
  for (const b of buttons) {
    if (b.action === "url") {
      if (b.target) rows.push([{ text: b.text, url: b.target }]);
      continue;
    }
    const payload = b.action === "event" ? `ev_${b.target}` : `bm_${b.action}`;
    if (opts.group) {
      if (opts.botUsername) rows.push([{ text: b.text, url: `https://t.me/${opts.botUsername.replace(/^@/, "")}?start=${payload}` }]);
      continue;
    }
    rows.push([{ text: b.text, callback_data: b.action === "event" ? `bev:${b.target}` : `bm:${b.action}` }]);
  }
  return rows.length ? { inline_keyboard: rows } : undefined;
}

/** Действие из ссылки t.me/бот?start=bm_events или ?start=ev_<id> */
export function startAction(payload: string | null | undefined): { action: MenuAction } | { eventId: string } | null {
  const p = String(payload ?? "");
  const menu = /^bm_([a-z]+)$/.exec(p);
  if (menu && (MENU_ACTIONS as string[]).includes(menu[1])) return { action: menu[1] as MenuAction };
  const ev = /^ev_([A-Za-z0-9]{6,40})$/.exec(p);
  if (ev) return { eventId: ev[1] };
  return null;
}
