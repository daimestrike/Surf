/** Разделы, доступ к которым супер-админ настраивает для каждого сотрудника. */
export const SECTIONS = [
  { key: "dashboard", href: "/dashboard", label: "Сегодня" },
  { key: "pipeline", href: "/pipeline", label: "Воронка" },
  { key: "tasks", href: "/tasks", label: "Задачи" },
  { key: "dialogs", href: "/dialogs", label: "Диалоги" },
  { key: "analytics", href: "/analytics", label: "Аналитика" },
  { key: "users", href: "/users", label: "Резиденты" },
  { key: "club_groups", href: "/club-groups", label: "Группы" },
  { key: "events", href: "/events", label: "Мероприятия" },
  { key: "tournaments", href: "/tournaments", label: "Турниры" },
  { key: "mastermind", href: "/mastermind", label: "Мастермайнд" },
  { key: "coffee", href: "/coffee", label: "Квантум Кофе" },
  { key: "broadcasts", href: "/broadcasts", label: "Рассылки" },
  { key: "knowledge", href: "/knowledge", label: "База знаний" },
  { key: "media", href: "/media", label: "Медиатека" },
  { key: "groups", href: "/groups", label: "Чаты Telegram" },
] as const;
export type SectionKey = (typeof SECTIONS)[number]["key"];
export const DEFAULT_SECTIONS: SectionKey[] = SECTIONS.filter(s => s.key !== "analytics").map(s => s.key);
export type AccessAccount = { role: string; canSeeAnalytics?: boolean; sectionAccess?: string | null };

export function parseSectionAccess(value: unknown): SectionKey[] | null {
  if (!Array.isArray(value) || value.some(k => !SECTIONS.some(s => s.key === k))) return null;
  return [...new Set(value)] as SectionKey[];
}

/** NULL сохраняет прежние права существующих аккаунтов. Пустой список закрывает всё. */
export function sectionsFor(account: AccessAccount): SectionKey[] {
  if (account.role === "super_admin") return SECTIONS.map(s => s.key);
  if (account.sectionAccess != null) {
    try { return parseSectionAccess(JSON.parse(account.sectionAccess)) ?? []; }
    catch { return []; }
  }
  return [...DEFAULT_SECTIONS, ...(account.canSeeAnalytics ? ["analytics" as const] : [])];
}

export function sectionOfPath(path: string): SectionKey | undefined {
  const pathname = path.split("?")[0];
  return SECTIONS.find(s => pathname === s.href || pathname.startsWith(s.href + "/"))?.key;
}

export function canAccessPath(path: string | undefined, sections: readonly SectionKey[], superAdmin = false): boolean {
  if (superAdmin) return true;
  if (!path) return false;
  const section = sectionOfPath(path);
  return section !== undefined && sections.includes(section);
}

export function firstSectionHref(sections: readonly SectionKey[]): string {
  return SECTIONS.find(s => sections.includes(s.key))?.href ?? "/access";
}
