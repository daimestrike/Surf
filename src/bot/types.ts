import type { Telegraf } from "telegraf";

/**
 * Что бот умеет делать. Раньше умение было одно и зашито в код, теперь набор
 * задаётся в панели галочками — один бот работает с резидентами клуба, другой
 * продаёт вход в него.
 */
export const MODULES = ["club", "sales", "catcher", "tournament"] as const;
export type ModuleKey = (typeof MODULES)[number];

export const MODULE_LABELS: Record<ModuleKey, string> = {
  club: "Клуб",
  sales: "Продажи",
  catcher: "Ловец заявок",
  tournament: "Турнир",
};

export const MODULE_HINTS: Record<ModuleKey, string> = {
  club: "Мероприятия, база знаний, Квантум Кофе, фотоальбомы, диалог с менеджером. Только для резидентов из базы.",
  sales: "Тарифы, приём заявок и чеков от людей вне клуба. Оплативший становится резидентом и получает ссылку в клубного бота.",
  catcher: "Сидит в чатах и группах, молча ловит заявки: интерес к клубу (распознаёт ИИ), обращения к боту, запросы на вступление. Заявки — в воронку «Новые», менеджеру — уведомление.",
  tournament: "Регистрация на турнир: анкета, реквизиты по кнопке организатора, чеки и подтверждение оплаты. Ставится отдельному боту, без других модулей.",
};

/** Разбирает JSON-поле Bot.modules, не падая на мусоре */
export function parseModules(raw: string): ModuleKey[] {
  try {
    const list = JSON.parse(raw || "[]");
    if (!Array.isArray(list)) return [];
    return list.filter((m): m is ModuleKey => MODULES.includes(m as ModuleKey));
  } catch {
    return [];
  }
}

/** Настройки одного бота — всё, что раньше лежало в единственной строке BotSettings */
export interface BotConfig {
  id: string;
  token: string;
  username: string;
  displayName: string;
  modules: ModuleKey[];
  isPrimary: boolean;
  managerTelegramId: string;
  aiModel: string;
  aiPromptExtra: string;
  joinCode: string;
}

/**
 * То, что модуль получает при подключении: сам бот, его настройки и общие
 * действия. Модуль не создаёт бота и не лезет в окружение — всё приходит сюда,
 * поэтому один и тот же код работает для любого числа ботов в процессе.
 */
/** Кнопки под уведомлением менеджеру: действие в боте или ссылка */
export type ManagerKeyboard = { inline_keyboard: Array<Array<{ text: string; callback_data: string } | { text: string; url: string }>> };

export interface BotRuntime {
  bot: Telegraf;
  cfg: BotConfig;
  /** Уведомление менеджеру этого бота. При сбое причина попадает в панель */
  notifyManager: (
    text: string,
    file?: { fileId: string; kind: "photo" | "document"; caption?: string },
    /** Кнопки под уведомлением: решение принимается прямо в Telegram */
    keyboard?: ManagerKeyboard
  ) => Promise<boolean>;
}
