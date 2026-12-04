/**
 * Разделы панели для навигации «туда и обратно».
 *
 * Карточку резидента открывают отовсюду: из воронки, групп, кофе, диалогов.
 * Раньше полная карточка знала только «Резиденты», и человек, пришедший из
 * воронки, возвращался не туда — а меню слева подсвечивало чужой раздел. Здесь
 * одна карта разделов, по которой строятся и подпись «← Воронка», и подсветка
 * в меню, и адрес возврата.
 */

const SECTIONS: Array<[prefix: string, label: string]> = [
  ["/pipeline", "Воронка"],
  ["/dashboard", "Сегодня"],
  ["/tasks", "Задачи"],
  ["/dialogs", "Диалоги"],
  ["/analytics", "Аналитика"],
  ["/finance", "Счета и оплаты"],
  ["/integrations", "Интеграции"],
  ["/club-groups", "Группы"],
  ["/events", "Мероприятия"],
  ["/tournaments", "Турниры"],
  ["/mastermind", "Мастермайнд"],
  ["/coffee", "Квантум Кофе"],
  ["/broadcasts", "Рассылки"],
  ["/surveys", "Опросы"],
  ["/users", "Резиденты"],
];

/** Только внутренний путь: внешняя ссылка в ?from= была бы открытым редиректом */
export function safeInternalPath(raw: string | null | undefined): string | null {
  const s = String(raw ?? "");
  return s.startsWith("/") && !s.startsWith("//") ? s : null;
}

/** Раздел по пути: «/pipeline?card=…» → { href: "/pipeline", label: "Воронка" } */
export function sectionOf(path: string | null | undefined): { href: string; label: string } | null {
  const p = safeInternalPath(path);
  if (!p) return null;
  const found = SECTIONS.find(([prefix]) => p === prefix || p.startsWith(prefix + "/") || p.startsWith(prefix + "?"));
  return found ? { href: found[0], label: found[1] } : null;
}

/**
 * Адрес полной карточки с возвратом на текущее место. В адрес возврата кладём
 * и открытую панель этого человека — «назад» приводит туда же, где он был.
 */
export function fullCardHref(userId: string): string {
  if (typeof window === "undefined") return `/users/${userId}`;
  const here = new URL(window.location.href);
  here.searchParams.set("card", `user:${userId}`);
  const from = here.pathname + here.search;
  return `/users/${userId}?from=${encodeURIComponent(from)}`;
}
