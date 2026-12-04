"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Route, SquareKanban, UsersRound, BarChart3,
  LayoutDashboard, Users, Calendar, BookOpen,
  MessageSquare, Image, LogOut, Sparkles, ClipboardList, ChevronLeft, ChevronRight, ChevronDown, Bell, ShieldCheck, Hash, Settings, Menu, X, Wallet, Coffee, ListChecks, Plug, Search, Smartphone, Trophy } from "lucide-react";
import { openSearch, searchShortcut, openAppShare } from "@/components/admin/search-events";
import { cn } from "@/lib/utils";
import { useState, useEffect, useMemo, useSyncExternalStore } from "react";
import { ThemePicker } from "@/components/admin/theme-picker";
import { openWhatsNew } from "@/components/admin/whats-new";
import { sectionOf } from "@/lib/nav-sections";
import { useSectionAccess } from "@/components/admin/role-context";
import { canAccessPath, firstSectionHref, type SectionKey } from "@/lib/section-access";

/**
 * Разделы только для супер-админа — ассистенту их не показываем. Деньги
 * (счета, тарифы) и сценарий бота продаж — тоже: лишним людям туда незачем
 */
const SUPER_ADMIN_ONLY = ["/admins", "/settings", "/finance", "/integrations", "/sales", "/presale", "/surveys"];

/**
 * Меню сгруппировано по тому, зачем сюда приходят: «Работа» — что делать
 * сегодня, «Клуб» — люди и события, «Настройки» — то, что меняют редко.
 * Клик по заголовку группы сворачивает её — каждый держит открытым то, чем
 * пользуется. Раздел, где человек сейчас, виден и в свёрнутой группе.
 */
const nav = [
  { section: "Работа" },
  { href: "/dashboard",   label: "Сегодня",         icon: LayoutDashboard },
  { href: "/pipeline",    label: "Воронка",         icon: SquareKanban },
  { href: "/tasks",       label: "Задачи",          icon: ListChecks },
  { href: "/dialogs",     label: "Диалоги",         icon: MessageSquare },
  { href: "/analytics",   label: "Аналитика",       icon: BarChart3 },
  { href: "/finance",     label: "Счета и оплаты",   icon: Wallet },
  { section: "Клуб" },
  { href: "/users",       label: "Резиденты",       icon: Users },
  { href: "/club-groups", label: "Группы",          icon: UsersRound },
  { href: "/events",      label: "Мероприятия",     icon: Calendar },
  { href: "/tournaments", label: "Турниры",         icon: Trophy },
  { href: "/mastermind",  label: "Мастермайнд",     icon: UsersRound },
  { href: "/coffee",      label: "Квантум Кофе",    icon: Coffee },
  { href: "/broadcasts",  label: "Рассылки",        icon: Bell },
  { href: "/surveys",     label: "Опросы",          icon: ClipboardList },
  { section: "Настройки" },
  { href: "/sales",       label: "Тарифы",          icon: Wallet },
  { href: "/presale",     label: "Сценарий бота",   icon: Route },
  { href: "/knowledge",   label: "База знаний",     icon: BookOpen },
  { href: "/media",       label: "Медиатека",       icon: Image },
  { href: "/groups",      label: "Чаты Telegram",   icon: Hash },
  { href: "/admins",      label: "Администраторы",  icon: ShieldCheck },
  { href: "/settings",    label: "Боты",            icon: Settings },
  { href: "/integrations", label: "Интеграции",     icon: Plug },
] as Array<{ section: string } | { href: string; label: string; icon: React.ElementType }>;

type NavItem = { href: string; label: string; icon: React.ElementType };
const isItem = (n: (typeof nav)[number]): n is NavItem => "href" in n;

/** Иконка раздела по адресу — та же, что в меню: заголовок страницы и пункт меню всегда совпадают */
export function navItemFor(path: string): NavItem | undefined {
  return nav.filter(isItem).filter(n => path === n.href || path.startsWith(n.href + "/")).sort((x, y) => y.href.length - x.href.length)[0];
}

/** Разделы, доступные сотруднику, одним списком — для поиска (Ctrl+K) */
export function useNavItems(): NavItem[] {
  const { role, sections } = useSectionAccess();
  return useMemo(() => visibleNav(role, sections).filter(isItem), [role, sections]);
}

/** Пункты меню, доступные этому сотруднику. Аналитику открывает супер-админ */
function visibleNav(role: string, sections: SectionKey[]) {
  const visible = nav.filter(n => {
    if (!isItem(n)) return true;
    return role === "super_admin" || (!SUPER_ADMIN_ONLY.includes(n.href) && canAccessPath(n.href, sections));
  });
  return visible.filter((item, index) => {
    if (isItem(item)) return true;
    const next = visible.slice(index + 1);
    const end = next.findIndex(n => !isItem(n));
    return next.slice(0, end < 0 ? next.length : end).some(isItem);
  });
}

/** Меню по группам: заголовок и его пункты */
function bySection(items: ReturnType<typeof visibleNav>) {
  const groups: Array<{ section: string; items: NavItem[] }> = [];
  for (const n of items) {
    if (!isItem(n)) groups.push({ section: n.section, items: [] });
    else groups.at(-1)?.items.push(n);
  }
  return groups.filter(g => g.items.length > 0);
}

/**
 * Свёрнутые группы меню. Общие для бокового меню и мобильного, переживают
 * перезагрузку. Хранятся у пользователя в браузере — это его удобство, не данные.
 */
const SECTIONS_KEY = "sidebar_sections_closed";
const SECTIONS_EVENT = "sidebar-sections";
const readClosed = () => { try { return localStorage.getItem(SECTIONS_KEY) ?? "[]"; } catch { return "[]"; } };
const subscribeSections = (notify: () => void) => {
  window.addEventListener(SECTIONS_EVENT, notify);
  window.addEventListener("storage", notify);
  return () => { window.removeEventListener(SECTIONS_EVENT, notify); window.removeEventListener("storage", notify); };
};

function useClosedSections() {
  const raw = useSyncExternalStore(subscribeSections, readClosed, () => "[]");
  const closed = useMemo<string[]>(() => {
    try { const v = JSON.parse(raw); return Array.isArray(v) ? v.filter(x => typeof x === "string") : []; } catch { return []; }
  }, [raw]);
  const toggle = (section: string) => {
    const next = closed.includes(section) ? closed.filter(s => s !== section) : [...closed, section];
    try { localStorage.setItem(SECTIONS_KEY, JSON.stringify(next)); } catch { /* приватное окно — свернётся до перезагрузки */ }
    window.dispatchEvent(new Event(SECTIONS_EVENT));
  };
  return { closed, toggle };
}

/** Заголовок группы — кнопка «свернуть/развернуть» */
function SectionToggle({ section, closed, hidden, first, onToggle, mobile }: {
  section: string; closed: boolean; hidden: number; first: boolean; onToggle: () => void; mobile?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={!closed}
      title={closed ? `Развернуть «${section}»` : `Свернуть «${section}»`}
      className={cn(
        "group w-full flex items-center gap-1 rounded-md text-[10px] uppercase tracking-wider text-[#86868b] font-medium hover:text-[#4a4a4f] transition-colors",
        mobile ? "px-3" : "px-2.5",
        first ? "pt-1 pb-1" : "pt-3 pb-1"
      )}
    >
      <span>{section}</span>
      {closed && hidden > 0 && <span className="normal-case tracking-normal text-[#a1a1a6]">· {hidden}</span>}
      <ChevronDown className={cn("ml-auto h-3 w-3 transition-transform duration-200 opacity-60 group-hover:opacity-100", closed && "-rotate-90")} />
    </button>
  );
}

/**
 * Какой раздел подсветить. Полная карточка резидента живёт по адресу /users/…,
 * но открывают её из воронки, групп, кофе — и подсветка «Резиденты» сбивала:
 * человек не понимал, где он и куда вернётся. Поэтому на карточке горит раздел,
 * из которого пришли (?from=), а без него — «Резиденты», как раньше.
 */
const subscribeHistory = (notify: () => void) => {
  window.addEventListener("popstate", notify);
  return () => window.removeEventListener("popstate", notify);
};

function useActivePath(): string {
  const path = usePathname();
  // Строку запроса читаем из адреса, а не через useSearchParams: меню лежит в
  // общем лейауте, и хук потребовал бы Suspense вокруг всей панели. На сервере
  // её нет — там горит раздел по пути, после загрузки уточняется
  const search = useSyncExternalStore(subscribeHistory, () => window.location.search, () => "");
  const from = path.startsWith("/users/") ? new URLSearchParams(search).get("from") : null;
  return (from && sectionOf(from)?.href) || path;
}

async function logout() {
  await fetch("/api/auth/logout", { method: "POST" });
  window.location.href = "/login";
}

export function Sidebar() {
  const { role, sections } = useSectionAccess();
  const path = useActivePath();
  const groups = bySection(visibleNav(role, sections));
  const { closed: closedSections, toggle: toggleSection } = useClosedSections();
  const [collapsed, setCollapsed] = useState(false);
  const [mounted, setMounted] = useState(false);

  // Persist collapse state
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const saved = localStorage.getItem("sidebar_collapsed");
      if (saved === "true") setCollapsed(true);
      setMounted(true);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    localStorage.setItem("sidebar_collapsed", String(next));
  };

  if (!mounted) return null;

  return (
    <aside
      className={cn(
        "app-sidebar hidden lg:flex flex-col h-screen flex-shrink-0 relative",
        "backdrop-blur-2xl border-r border-black/[0.06]",
        "transition-all duration-300 ease-[cubic-bezier(.4,0,.2,1)]",
        collapsed ? "w-[56px]" : "w-[220px]"
      )}
    >
      {/* Logo */}
      <Link href={firstSectionHref(sections)} className={cn(
        "flex items-center gap-2.5 border-b border-black/[0.06] flex-shrink-0 hover:bg-black/[0.03] transition-colors",
        collapsed ? "h-14 justify-center px-0" : "h-14 px-4"
      )}>
        <div className="w-7 h-7 rounded-[8px] flex-shrink-0 overflow-hidden bg-black flex items-center justify-center" style={{ backdropFilter: "blur(8px)" }}>
          <img src="https://s3.twcstorage.ru/5e559db6-b49dc67b-2ab0-4413-9567-c6e34e6a5bd4/favicon.png.webp" alt="Квантум" className="w-full h-full object-cover mix-blend-lighten" />
        </div>
        {!collapsed && (
          <span className="font-heading font-bold text-[15px] text-[#111] tracking-[-0.02em] truncate">
            Квантум
          </span>
        )}
      </Link>

      {/* Поиск по всей панели: люди, заявки, мероприятия, задачи, разделы */}
      <div className={cn("pt-2", collapsed ? "px-1.5" : "px-2")}>
        <button
          type="button"
          onClick={openSearch}
          title={collapsed ? `Поиск (${searchShortcut()})` : undefined}
          className={cn(
            "flex items-center rounded-[10px] text-[#545458] bg-black/[0.04] hover:bg-black/[0.07] hover:text-[#111] transition-colors",
            collapsed ? "h-9 w-9 justify-center mx-auto" : "h-9 w-full gap-2.5 px-2.5",
          )}
        >
          <Search className="h-[16px] w-[16px] flex-shrink-0" />
          {!collapsed && <>
            <span className="text-[13px] flex-1 text-left">Поиск</span>
            <kbd className="rounded-md border border-black/10 bg-white/70 px-1.5 py-px font-sans text-[10px] text-[#6e6e73]">{searchShortcut()}</kbd>
          </>}
        </button>
      </div>

      {/* Nav */}
      <nav className={cn("flex-1 py-2 overflow-y-auto", collapsed ? "px-1.5" : "px-2")}>
        {groups.map((g, gi) => {
          // В узком меню только иконки: заголовков нет, сворачивать нечего — видно всё
          const isClosed = !collapsed && closedSections.includes(g.section);
          const shown = isClosed ? g.items.filter(n => path.startsWith(n.href)) : g.items;
          return (
            <div key={g.section}>
              {collapsed
                ? <div className={cn("h-px bg-black/[0.08] mx-2", gi === 0 ? "hidden" : "my-2")} />
                : <SectionToggle section={g.section} closed={isClosed} hidden={g.items.length - shown.length} first={gi === 0} onToggle={() => toggleSection(g.section)} />}
              {shown.map(({ href, label, icon: Icon }) => {
                const active = path.startsWith(href);
                return (
                  <Link
                    key={href}
                    href={href}
                    title={collapsed ? label : undefined}
                    className={cn(
                      "flex items-center rounded-[10px] mb-0.5 transition-all duration-150",
                      collapsed ? "h-9 w-9 justify-center mx-auto" : "h-9 gap-2.5 px-2.5",
                      active
                        ? "bg-[#111] text-white"
                        : "text-[#3f3f44] hover:bg-black/[0.06] hover:text-[#111]"
                    )}
                  >
                    <Icon className="h-[17px] w-[17px] flex-shrink-0" />
                    {!collapsed && (
                      <span className="text-[13px] font-medium truncate">{label}</span>
                    )}
                  </Link>
                );
              })}
            </div>
          );
        })}
      </nav>

      {/* Оформление + выход */}
      <div className={cn("border-t border-black/[0.06] py-2 space-y-0.5", collapsed ? "px-1.5" : "px-2")}>
        {/* Окно «Что нового» можно открыть снова в любой момент */}
        <button
          onClick={openWhatsNew}
          title={collapsed ? "Что нового" : undefined}
          className={cn(
            "flex items-center rounded-[10px] w-full text-[#636366] hover:bg-black/[0.06] hover:text-[#111] transition-all duration-150",
            collapsed ? "h-9 w-9 justify-center mx-auto" : "h-9 gap-2.5 px-2.5"
          )}
        >
          <Sparkles className="h-[17px] w-[17px] flex-shrink-0" />
          {!collapsed && <span className="text-[13px] font-medium">Что нового</span>}
        </button>
        {/* Ссылка и файл приложения — отправить резиденту */}
        <button
          onClick={openAppShare}
          title={collapsed ? "Приложение для Android" : undefined}
          className={cn(
            "flex items-center rounded-[10px] w-full text-[#636366] hover:bg-black/[0.06] hover:text-[#111] transition-all duration-150",
            collapsed ? "h-9 w-9 justify-center mx-auto" : "h-9 gap-2.5 px-2.5"
          )}
        >
          <Smartphone className="h-[17px] w-[17px] flex-shrink-0" />
          {!collapsed && <span className="text-[13px] font-medium">Приложение</span>}
        </button>
        <ThemePicker collapsed={collapsed} />
        <button
          onClick={logout}
          title={collapsed ? "Выйти" : undefined}
          className={cn(
            "flex items-center rounded-[10px] w-full text-[#636366] hover:bg-black/[0.06] hover:text-[#111] transition-all duration-150",
            collapsed ? "h-9 w-9 justify-center mx-auto" : "h-9 gap-2.5 px-2.5"
          )}
        >
          <LogOut className="h-[17px] w-[17px] flex-shrink-0" />
          {!collapsed && <span className="text-[13px] font-medium">Выйти</span>}
        </button>
      </div>

      {/* Collapse toggle */}
      <button
        onClick={toggle}
        className="absolute -right-3 top-[52px] w-6 h-6 rounded-full bg-white border border-black/[0.1] flex items-center justify-center shadow-sm hover:bg-gray-50 transition-colors z-10"
      >
        {collapsed
          ? <ChevronRight className="h-3 w-3 text-[#3f3f44]" />
          : <ChevronLeft className="h-3 w-3 text-[#3f3f44]" />}
      </button>
    </aside>
  );
}

/* Mobile top bar — separate component */
export function MobileTopBar() {
  const { role, sections } = useSectionAccess();
  const groups = bySection(visibleNav(role, sections));
  const { closed: closedSections, toggle: toggleSection } = useClosedSections();
  const [open, setOpen] = useState(false);
  const path = useActivePath();

  return (
    <>
      <div className="app-mobile-nav lg:hidden fixed top-0 inset-x-0 z-40 h-12 flex items-center px-4 gap-3 backdrop-blur-xl border-b border-black/[0.06]">
        <Link href={firstSectionHref(sections)} className="flex items-center gap-2 flex-1 min-w-0">
          <div className="w-6 h-6 rounded-[7px] overflow-hidden bg-black flex items-center justify-center shrink-0">
            <img src="https://s3.twcstorage.ru/5e559db6-b49dc67b-2ab0-4413-9567-c6e34e6a5bd4/favicon.png.webp" alt="Квантум" className="w-full h-full object-cover mix-blend-lighten" />
          </div>
          <span className="font-heading font-bold text-[15px] text-[#111] truncate">Квантум</span>
        </Link>
        <button onClick={() => { setOpen(false); openSearch(); }} aria-label="Поиск" className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-black/[0.06] transition-colors shrink-0">
          <Search className="h-[18px] w-[18px] text-[#111]" />
        </button>
        <button onClick={() => setOpen(o => !o)} className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-black/[0.06] transition-colors shrink-0">
          {open ? <X className="h-5 w-5 text-[#111]" /> : <Menu className="h-5 w-5 text-[#111]" />}
        </button>
      </div>

      {open && (
        <>
          <div className="lg:hidden fixed inset-0 z-30 mt-12 bg-black/20 backdrop-blur-sm" onClick={() => setOpen(false)} />
          <nav className="app-mobile-nav lg:hidden fixed top-12 left-0 bottom-0 z-40 w-56 backdrop-blur-2xl border-r border-black/[0.06] flex flex-col py-2 px-2">
            <div className="flex-1 overflow-y-auto">
              {groups.map((g, gi) => {
                const isClosed = closedSections.includes(g.section);
                const shown = isClosed ? g.items.filter(n => path.startsWith(n.href)) : g.items;
                return (
                  <div key={g.section}>
                    <SectionToggle mobile section={g.section} closed={isClosed} hidden={g.items.length - shown.length} first={gi === 0} onToggle={() => toggleSection(g.section)} />
                    {shown.map(({ href, label, icon: Icon }) => {
                      const active = path.startsWith(href);
                      return (
                        <Link key={href} href={href} onClick={() => setOpen(false)}
                          className={cn("flex items-center gap-2.5 h-10 px-3 rounded-[10px] mb-0.5 text-[13px] font-medium transition-all",
                            active ? "bg-[#111] text-white" : "text-[#3f3f44] hover:bg-black/[0.06] hover:text-[#111]")}>
                          <Icon className="h-[17px] w-[17px] shrink-0" />{label}
                        </Link>
                      );
                    })}
                  </div>
                );
              })}
            </div>
            <div className="mt-auto border-t border-black/[0.06] pt-2 space-y-0.5">
              <button onClick={() => { setOpen(false); openWhatsNew(); }} className="flex items-center gap-2.5 h-10 px-3 rounded-[10px] w-full text-[13px] font-medium text-[#636366] hover:bg-black/[0.06] hover:text-[#111] transition-all">
                <Sparkles className="h-[17px] w-[17px] shrink-0" />Что нового
              </button>
              <ThemePicker />
              <button onClick={logout} className="flex items-center gap-2.5 h-10 px-3 rounded-[10px] w-full text-[13px] font-medium text-[#636366] hover:bg-black/[0.06] hover:text-[#111] transition-all">
                <LogOut className="h-[17px] w-[17px] shrink-0" />Выйти
              </button>
            </div>
          </nav>
        </>
      )}
    </>
  );
}
