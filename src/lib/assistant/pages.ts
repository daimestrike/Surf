/**
 * Разделы панели глазами ассистента: куда он может открыть, кому туда можно и
 * что там делают. Описание идёт и в классификатор (по нему он выбирает раздел),
 * и в ответы на «где у нас…» — поэтому оно про дело, а не про интерфейс.
 *
 * Доступ дублирует меню (components/admin/sidebar): ассистент не зовёт туда,
 * куда сотрудника не пустят. Сам доступ всё равно проверяют страница и API.
 */

import { sectionOfPath, type SectionKey } from "@/lib/section-access";

export type Access = "all" | "super" | "analytics";

export interface Page {
  key: string;
  href: string;
  label: string;
  access: Access;
  /** Что здесь делают — для классификатора и справки */
  about: string;
  /** Какие параметры адреса страница понимает — ассистент подставляет только их */
  params?: Record<string, string>;
}

export const PAGES: Page[] = [
  { key: "dashboard", href: "/dashboard", label: "Сегодня", access: "all",
    about: "Что горит сегодня: входящие, просроченные задачи, оплаты на проверке, истекающие членства, ближайшие мероприятия" },
  { key: "pipeline", href: "/pipeline", label: "Воронка", access: "all",
    about: "Заявки и резиденты по стадиям: новые, в работе, одобрен, встреча с основателями, верификация, договор и счёт, ждём оплату, внедрение, в клубе, истекает, вышли, отказ. Перевод между стадиями, ответственный" },
  { key: "tasks", href: "/tasks", label: "Задачи", access: "all",
    about: "Задачи сотрудников на досках: сроки, срочность, ответственный, комментарии, отсылки @",
    params: { task: "id задачи — открыть её", view: "due — вид «По срокам»", mode: "all — все задачи (супер-админ)" } },
  { key: "dialogs", href: "/dialogs", label: "Диалоги", access: "all",
    about: "Переписка резидентов с ботом; менеджер подключается и отвечает от имени клуба" },
  { key: "analytics", href: "/analytics", label: "Аналитика", access: "analytics",
    about: "Выручка, дебиторка, отток, посещаемость мероприятий, конверсия воронки" },
  { key: "finance", href: "/finance", label: "Счета и оплаты", access: "super",
    about: "Счета резидентам, банковские поступления, сверка с 1С" },
  { key: "users", href: "/users", label: "Резиденты", access: "all",
    about: "Список резидентов и сотрудников: карточки, анкеты, телефоны, членство «оплачено до», группы, приглашения в бота",
    params: { q: "строка поиска", add: "1 — открыть форму добавления" } },
  { key: "club_groups", href: "/club-groups", label: "Группы", access: "all",
    about: "Группы клуба, их составы и кураторы" },
  { key: "events", href: "/events", label: "Мероприятия", access: "all",
    about: "Бизнес-завтраки, воркшопы и другие встречи: создание, анонс в боте, запись участников и гостей, места, оплата участия, отметка «был»",
    params: { new: "1 — открыть форму нового мероприятия" } },
  { key: "mastermind", href: "/mastermind", label: "Мастермайнд", access: "all",
    about: "Встречи групп мастермайнда, регистрации и оплаты" },
  { key: "coffee", href: "/coffee", label: "Квантум Кофе", access: "all",
    about: "Подбор пар для знакомств резидентов по анкетам, история встреч" },
  { key: "broadcasts", href: "/broadcasts", label: "Рассылки", access: "all",
    about: "Рассылки через бота: всем, записавшимся на мероприятие, выбранным; сразу, по расписанию, регулярно",
    params: { new: "1 — открыть форму новой рассылки" } },
  { key: "surveys", href: "/surveys", label: "Опросы", access: "super",
    about: "Опросы резидентов в боте: конструктор, рассылка, ответы и итоги" },
  { key: "sales", href: "/sales", label: "Тарифы", access: "super",
    about: "Тарифы членства и бот продаж" },
  { key: "presale", href: "/presale", label: "Сценарий бота", access: "super",
    about: "Экраны и тексты знакомства с клубом в боте продаж" },
  { key: "knowledge", href: "/knowledge", label: "База знаний", access: "all",
    about: "Статьи и разделы, которые резиденты читают в боте" },
  { key: "media", href: "/media", label: "Медиатека", access: "all",
    about: "Фотоальбомы мероприятий" },
  { key: "groups", href: "/groups", label: "Чаты Telegram", access: "all",
    about: "Telegram-чаты и каналы клуба, их участники, заявки на вступление" },
  { key: "admins", href: "/admins", label: "Администраторы", access: "super",
    about: "Аккаунты панели, роли, доступ к аналитике" },
  { key: "settings", href: "/settings", label: "Боты", access: "super",
    about: "Боты клуба: токены, модули, промпт ИИ" },
];

export const pageByKey = (key: string) => PAGES.find(p => p.key === key);

export function canOpen(page: Page, who: { superAdmin: boolean; analytics: boolean; sections: SectionKey[] }): boolean {
  if (who.superAdmin) return true;
  const section = sectionOfPath(page.href);
  if (section) return who.sections.includes(section);
  if (page.access === "all") return false;
  if (page.access === "analytics") return who.superAdmin || who.analytics;
  return who.superAdmin;
}

/** Раздел по адресу — чтобы сказать модели, где сейчас сотрудник */
export function pageOfPath(path: string): Page | undefined {
  const p = path.split("?")[0];
  if (p.startsWith("/users/")) return pageByKey("users");
  return PAGES.find(pg => p === pg.href || p.startsWith(pg.href + "/"));
}

/** Адрес страницы только с теми параметрами, которые она понимает */
export function pageHref(page: Page, params?: Record<string, unknown>): string {
  const allowed = Object.keys(page.params ?? {});
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) {
    if (allowed.includes(k) && v !== undefined && v !== null && String(v).trim()) q.set(k, String(v).trim().slice(0, 200));
  }
  const s = q.toString();
  return s ? `${page.href}?${s}` : page.href;
}
