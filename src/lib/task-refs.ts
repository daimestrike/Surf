/**
 * Что можно упомянуть через @ в задаче. Модуль без базы — его читает и
 * поле ввода, и сервер.
 *
 * Отсылка — это адрес внутри панели. Задача «создай рассылку про ужин»
 * ведёт прямо в форму рассылки, «напомни продлиться» — в список тех, у кого
 * истекает членство. Так задачей можно назначить любую работу в панели.
 */

export type RefKind = "staff" | "resident" | "lead" | "page" | "action" | "filter" | "stat" | "event" | "group" | "mastermind" | "broadcast";

export interface RefOption {
  kind: RefKind; label: string; href: string; hint?: string;
  /** Слова для поиска, которых нет в подписи: «продлить» найдёт «Заканчивается членство» */
  keywords?: string;
}

export const REF_KIND_LABEL: Record<RefKind, string> = {
  staff: "Сотрудники", resident: "Резиденты", lead: "Заявки", action: "Действия", filter: "Списки", stat: "Статистика — цифра на сегодня",
  page: "Страницы", event: "Мероприятия", group: "Группы", mastermind: "Мастермайнды", broadcast: "Рассылки",
};

/** Все разделы панели — сослаться можно на любой */
export const PAGE_REFS: RefOption[] = [
  { kind: "page", label: "Сегодня", href: "/dashboard" },
  { kind: "page", label: "Воронка", href: "/pipeline" },
  { kind: "page", label: "Задачи", href: "/tasks" },
  { kind: "page", label: "Диалоги", href: "/dialogs" },
  { kind: "page", label: "Аналитика", href: "/analytics", keywords: "статистика отчёт" },
  { kind: "page", label: "Аналитика · Выручка", href: "/analytics?tab=revenue", keywords: "статистика деньги оплаты доход" },
  { kind: "page", label: "Аналитика · Воронка продаж", href: "/analytics?tab=funnel", keywords: "статистика заявки конверсия" },
  { kind: "page", label: "Аналитика · Мероприятия", href: "/analytics?tab=events", keywords: "статистика посещаемость" },
  { kind: "page", label: "Аналитика · Резиденты и группы", href: "/analytics?tab=residents", keywords: "статистика удержание отток" },
  { kind: "page", label: "Счета и оплаты", href: "/finance" },
  { kind: "page", label: "Резиденты", href: "/users" },
  { kind: "page", label: "Группы", href: "/club-groups" },
  { kind: "page", label: "Мероприятия", href: "/events" },
  { kind: "page", label: "Мастермайнд", href: "/mastermind" },
  { kind: "page", label: "Квантум Кофе", href: "/coffee" },
  { kind: "page", label: "Рассылки", href: "/broadcasts" },
  { kind: "page", label: "Опросы", href: "/surveys", keywords: "обратная связь отзыв анкета" },
  { kind: "page", label: "Тарифы", href: "/sales" },
  { kind: "page", label: "Сценарий бота", href: "/presale" },
  { kind: "page", label: "База знаний", href: "/knowledge" },
  { kind: "page", label: "Медиатека", href: "/media" },
  { kind: "page", label: "Чаты Telegram", href: "/groups" },
  { kind: "page", label: "Администраторы", href: "/admins" },
  { kind: "page", label: "Боты", href: "/settings" },
];

/** Действия — открывают сразу форму, а не раздел */
export const ACTION_REFS: RefOption[] = [
  { kind: "action", label: "Создать рассылку", href: "/broadcasts?new=1", hint: "откроется форма рассылки", keywords: "написать всем сообщение анонс разослать" },
  { kind: "action", label: "Создать мероприятие", href: "/events?new=1", hint: "откроется форма мероприятия", keywords: "событие встреча ужин завтрак" },
  { kind: "action", label: "Создать встречу мастермайнда", href: "/mastermind", hint: "раздел «Мастермайнд»" },
  { kind: "action", label: "Добавить резидента", href: "/users?add=1", hint: "откроется быстрое добавление", keywords: "новый завести карточку" },
  { kind: "action", label: "Подобрать пары Квантум Кофе", href: "/coffee", keywords: "знакомство нетворкинг" },
  { kind: "action", label: "Выставить счёт", href: "/finance", keywords: "оплата деньги счет" },
];

/** Готовые списки — кому позвонить, кого продлить, кого позвать в бот */
export const FILTER_REFS: RefOption[] = [
  { kind: "filter", label: "Заканчивается членство", href: "/users?due=expiring", hint: "истекает в ближайшие 2 недели", keywords: "продлить продление истекает оплата" },
  { kind: "filter", label: "Членство просрочено", href: "/users?due=expired", keywords: "должники долг продлить не оплатили" },
  { kind: "filter", label: "Членство не заведено", href: "/users?due=none" },
  { kind: "filter", label: "Платящие резиденты", href: "/users?who=paying" },
  { kind: "filter", label: "Не вошли в бот", href: "/users?who=invited", hint: "отправить ссылку-приглашение", keywords: "пригласить приглашение ссылка" },
  { kind: "filter", label: "На внедрении", href: "/users?who=onboarding" },
  { kind: "filter", label: "Анкета не заполнена", href: "/users?profile=empty" },
  { kind: "filter", label: "Доступ к боту закрыт", href: "/users?who=blocked" },
  { kind: "filter", label: "Вышли из клуба", href: "/users?who=left" },
];

export const STATIC_REFS = [...ACTION_REFS, ...FILTER_REFS, ...PAGE_REFS];


/** Слова строки — для поиска по началу слова, без регистра и «ё» */
export const wordsOf = (text: string) => text.toLowerCase().replace(/ё/g, "е").split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Каждое слово запроса — начало какого-то слова в тексте. По началу, а не
 * по вхождению: иначе «ива» находило «заканч-ива-ется»
 */
export function matchesQuery(text: string, q: string): boolean {
  const hay = wordsOf(text);
  return wordsOf(q).every(w => hay.some(h => h.startsWith(w)));
}

export function refMatches(r: RefOption, q: string): boolean {
  return matchesQuery(`${r.label} ${r.hint ?? ""} ${r.keywords ?? ""} ${REF_KIND_LABEL[r.kind]}`, q);
}
