"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Route, SquareKanban, UsersRound, BarChart3,
  LayoutDashboard, Users, Calendar, BookOpen,
  MessageSquare, Image, LogOut, Sparkles, ClipboardList, ChevronLeft, ChevronRight, Bell, ShieldCheck, Hash, Settings, Menu, X, Wallet, Coffee, ListChecks } from "lucide-react";
import { cn } from "@/lib/utils";
import { useState, useEffect, useSyncExternalStore } from "react";
import { ThemePicker } from "@/components/admin/theme-picker";
import { openWhatsNew } from "@/components/admin/whats-new";
import { sectionOf } from "@/lib/nav-sections";
import { useSectionAccess } from "@/components/admin/role-context";
import { canAccessPath, firstSectionHref, type SectionKey } from "@/lib/section-access";

/**
 * Разделы только для супер-админа — ассистенту их не показываем. Деньги
 * (счета, тарифы) и сценарий бота продаж — тоже: лишним людям туда незачем
 */
const SUPER_ADMIN_ONLY = ["/admins", "/settings", "/finance", "/sales", "/presale", "/surveys"];

/**
 * Меню сгруппировано по тому, зачем сюда приходят: «Работа» — что делать
 * сегодня, «Клуб» — люди и события, «Настройки» — то, что меняют редко.
 * Заголовок группы — разделитель, а не пункт: клика по нему нет.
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
] as Array<{ section: string } | { href: string; label: string; icon: React.ElementType }>;

type NavItem = { href: string; label: string; icon: React.ElementType };
const isItem = (n: (typeof nav)[number]): n is NavItem => "href" in n;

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
  const items = visibleNav(role, sections);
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

      {/* Nav */}
      <nav className={cn("flex-1 py-2 overflow-y-auto", collapsed ? "px-1.5" : "px-2")}>
        {items.map((n, i) => {
          if (!isItem(n)) {
            return collapsed
              ? <div key={n.section} className={cn("h-px bg-black/[0.08] mx-2", i === 0 ? "hidden" : "my-2")} />
              : <p key={n.section} className={cn("px-2.5 text-[10px] uppercase tracking-wider text-[#aeaeb2] font-medium", i === 0 ? "pt-1 pb-1" : "pt-3 pb-1")}>{n.section}</p>;
          }
          const { href, label, icon: Icon } = n;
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
                  : "text-[#555] hover:bg-black/[0.06] hover:text-[#111]"
              )}
            >
              <Icon className="h-[17px] w-[17px] flex-shrink-0" />
              {!collapsed && (
                <span className="text-[13px] font-medium truncate">{label}</span>
              )}
            </Link>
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
            "flex items-center rounded-[10px] w-full text-[#888] hover:bg-black/[0.06] hover:text-[#111] transition-all duration-150",
            collapsed ? "h-9 w-9 justify-center mx-auto" : "h-9 gap-2.5 px-2.5"
          )}
        >
          <Sparkles className="h-[17px] w-[17px] flex-shrink-0" />
          {!collapsed && <span className="text-[13px] font-medium">Что нового</span>}
        </button>
        <ThemePicker collapsed={collapsed} />
        <button
          onClick={logout}
          title={collapsed ? "Выйти" : undefined}
          className={cn(
            "flex items-center rounded-[10px] w-full text-[#888] hover:bg-black/[0.06] hover:text-[#111] transition-all duration-150",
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
          ? <ChevronRight className="h-3 w-3 text-[#555]" />
          : <ChevronLeft className="h-3 w-3 text-[#555]" />}
      </button>
    </aside>
  );
}

/* Mobile top bar — separate component */
export function MobileTopBar() {
  const { role, sections } = useSectionAccess();
  const items = visibleNav(role, sections);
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
        <button onClick={() => setOpen(o => !o)} className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-black/[0.06] transition-colors shrink-0">
          {open ? <X className="h-5 w-5 text-[#111]" /> : <Menu className="h-5 w-5 text-[#111]" />}
        </button>
      </div>

      {open && (
        <>
          <div className="lg:hidden fixed inset-0 z-30 mt-12 bg-black/20 backdrop-blur-sm" onClick={() => setOpen(false)} />
          <nav className="app-mobile-nav lg:hidden fixed top-12 left-0 bottom-0 z-40 w-56 backdrop-blur-2xl border-r border-black/[0.06] flex flex-col py-2 px-2">
            {items.map((n, i) => {
              if (!isItem(n)) return <p key={n.section} className={cn("px-3 text-[10px] uppercase tracking-wider text-[#aeaeb2] font-medium", i === 0 ? "pt-1 pb-1" : "pt-3 pb-1")}>{n.section}</p>;
              const { href, label, icon: Icon } = n;
              const active = path.startsWith(href);
              return (
                <Link key={href} href={href} onClick={() => setOpen(false)}
                  className={cn("flex items-center gap-2.5 h-10 px-3 rounded-[10px] mb-0.5 text-[13px] font-medium transition-all",
                    active ? "bg-[#111] text-white" : "text-[#555] hover:bg-black/[0.06] hover:text-[#111]")}>
                  <Icon className="h-[17px] w-[17px] shrink-0" />{label}
                </Link>
              );
            })}
            <div className="mt-auto border-t border-black/[0.06] pt-2 space-y-0.5">
              <button onClick={() => { setOpen(false); openWhatsNew(); }} className="flex items-center gap-2.5 h-10 px-3 rounded-[10px] w-full text-[13px] font-medium text-[#888] hover:bg-black/[0.06] hover:text-[#111] transition-all">
                <Sparkles className="h-[17px] w-[17px] shrink-0" />Что нового
              </button>
              <ThemePicker />
              <button onClick={logout} className="flex items-center gap-2.5 h-10 px-3 rounded-[10px] w-full text-[13px] font-medium text-[#888] hover:bg-black/[0.06] hover:text-[#111] transition-all">
                <LogOut className="h-[17px] w-[17px] shrink-0" />Выйти
              </button>
            </div>
          </nav>
        </>
      )}
    </>
  );
}
