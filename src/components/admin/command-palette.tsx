"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Search, UserRound, Inbox, Calendar, ListChecks, BookOpen, UsersRound, Plus, CornerDownLeft,
  MessageSquare, CalendarClock, Loader2, History, Smartphone, type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { notify } from "@/components/ui/feedback";
import { useCards } from "@/components/admin/pipeline/card-provider";
import { useCanAccess } from "@/components/admin/role-context";
import { useNavItems } from "@/components/admin/sidebar";
import { OPEN_SEARCH, openAppShare } from "@/components/admin/search-events";
import { matchScore } from "@/lib/search";
import type { ResultKind } from "@/lib/search";

/**
 * Поиск по панели — Ctrl+K (⌘K) из любого места.
 *
 * Раньше, чтобы найти человека, надо было сначала угадать раздел: он в
 * резидентах, в заявках или только в группе? Здесь одно поле: резиденты,
 * заявки, мероприятия, задачи, статьи, группы и сами разделы. У резидента
 * прямо в строке — «Продлить» и «Написать», без захода в карточку.
 *
 * Ищет только по разделам, открытым сотруднику: сервер не отдаёт остальное.
 */

interface Item {
  key: string;
  kind: ResultKind | "nav" | "action" | "recent";
  id: string;
  title: string;
  subtitle?: string;
  href?: string;
  icon: LucideIcon;
}
interface Group { key: string; label: string; items: Item[] }

const KIND_ICON: Record<ResultKind, LucideIcon> = {
  user: UserRound, lead: Inbox, event: Calendar, task: ListChecks, article: BookOpen, group: UsersRound,
};

const RECENT_KEY = "kvantum_search_recent";
type Recent = Pick<Item, "kind" | "id" | "title" | "subtitle" | "href">;
function readRecent(): Recent[] {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]").slice(0, 5); } catch { return []; }
}
function saveRecent(it: Item) {
  if (it.kind === "nav" || it.kind === "action") return;
  try {
    const kind = it.kind === "recent" ? undefined : it.kind;
    const entry = { kind: kind ?? "user", id: it.id, title: it.title, subtitle: it.subtitle, href: it.href };
    const next = [entry, ...readRecent().filter(r => !(r.id === it.id))].slice(0, 5);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch { /* приватный режим — просто без истории */ }
}

export function CommandPalette() {
  const router = useRouter();
  const { openCard } = useCards();
  const canAccess = useCanAccess();
  const nav = useNavItems();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Group[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<Recent[]>([]);
  const listRef = useRef<HTMLDivElement>(null);

  // Ctrl+K / ⌘K — открыть и закрыть; кнопки в меню шлют событие
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === "k" || e.key === "K" || e.code === "KeyK")) {
        e.preventDefault();
        setOpen(o => !o);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_SEARCH, onOpen);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener(OPEN_SEARCH, onOpen); };
  }, []);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => { setQ(""); setResults([]); setActive(0); setRecent(readRecent()); }, 0);
    return () => clearTimeout(t);
  }, [open]);

  // Запрос к серверу — с паузой на набор и отменой устаревшего
  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) { const t = setTimeout(() => { setResults([]); setLoading(false); }, 0); return () => clearTimeout(t); }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: ctrl.signal });
        const data = r.ok ? await r.json() : { groups: [] };
        setResults((data.groups ?? []).map((g: { key: string; label: string; items: Array<Omit<Item, "key" | "icon"> & { kind: ResultKind }> }) => ({
          key: g.key, label: g.label,
          items: g.items.map(it => ({ ...it, key: `${it.kind}:${it.id}`, icon: KIND_ICON[it.kind] })),
        })));
        setActive(0);
      } catch { /* отменили — пришёл новый запрос */ }
      if (!ctrl.signal.aborted) setLoading(false);
    }, 150);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [q]);

  // Действия и разделы — без сервера, сразу
  const commands = useMemo<Group[]>(() => {
    const actions: Item[] = [
      { key: "a:user", kind: "action", id: "new-user", title: "Новый резидент", href: "/users?add=1", icon: Plus },
      { key: "a:event", kind: "action", id: "new-event", title: "Новое мероприятие", href: "/events?new=1", icon: Plus },
      { key: "a:broadcast", kind: "action", id: "new-broadcast", title: "Новая рассылка", href: "/broadcasts?new=1", icon: Plus },
    ].filter(a => canAccess(a.href!.split("?")[0])) as Item[];
    // Ссылка на приложение нужна всем, кто общается с резидентами
    actions.push({ key: "a:android", kind: "action", id: "android-app", title: "Приложение для Android: ссылка и файл", subtitle: "скачать APK, отправить резиденту", icon: Smartphone });
    const sections: Item[] = nav.map(n => ({ key: `n:${n.href}`, kind: "nav", id: n.href, title: n.label, subtitle: "Раздел", href: n.href, icon: n.icon as LucideIcon }));
    const query = q.trim();
    const pick = (list: Item[]) => query ? list.filter(i => matchScore(query, [i.title, i.kind === "action" ? i.subtitle ?? "" : ""]) !== null) : list;
    return [
      { key: "actions", label: "Действия", items: pick(actions) },
      { key: "nav", label: "Перейти", items: pick(sections) },
    ].filter(g => g.items.length);
  }, [nav, canAccess, q]);

  const groups = useMemo<Group[]>(() => {
    const recentGroup: Group[] = !q.trim() && recent.length
      ? [{ key: "recent", label: "Недавние", items: recent.map(r => ({ ...r, key: `r:${r.id}`, kind: r.kind as Item["kind"], icon: r.kind in KIND_ICON ? KIND_ICON[r.kind as ResultKind] : History })) }]
      : [];
    return [...recentGroup, ...results, ...commands];
  }, [recent, results, commands, q]);

  const flat = useMemo(() => groups.flatMap(g => g.items), [groups]);

  // Активная строка всегда видна
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const go = useCallback((it: Item) => {
    saveRecent(it);
    setOpen(false);
    if (it.id === "android-app") openAppShare();
    else if (it.kind === "user" || it.kind === "lead") openCard(it.kind, it.id);
    else if (it.href) router.push(it.href);
  }, [openCard, router]);

  const writeTo = useCallback(async (it: Item) => {
    saveRecent(it);
    setOpen(false);
    const r = await fetch("/api/dialogs/open", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: it.id }) });
    if (!r.ok) { notify(`Не удалось открыть диалог\n\n${(await r.json().catch(() => ({})))?.error ?? r.status}`); return; }
    router.push(`/dialogs?open=${(await r.json()).id}`);
  }, [router]);

  const extend = useCallback((it: Item) => {
    saveRecent(it);
    setOpen(false);
    router.push(`/users/${it.id}?extend=1`);
  }, [router]);

  const canWrite = canAccess("/dialogs");

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive(a => Math.min(a + 1, flat.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
    else if (e.key === "Enter") {
      e.preventDefault();
      const it = flat[active];
      if (!it) return;
      // Alt+Enter — «Написать», Shift+Enter — «Продлить» у резидента
      if (it.kind === "user" && e.altKey && canWrite) void writeTo(it);
      else if (it.kind === "user" && e.shiftKey) extend(it);
      else go(it);
    }
  };

  let index = -1;

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="modal-overlay fixed inset-0 z-[80] bg-black/25 backdrop-blur-[2px]" />
        <Dialog.Content
          aria-describedby={undefined}
          onKeyDown={onKeyDown}
          className="modal-content fixed left-1/2 top-[12vh] z-[80] -translate-x-1/2 w-[calc(100vw-2rem)] sm:max-w-[640px] rounded-2xl bg-white shadow-[0_20px_60px_rgba(0,0,0,0.25)] border border-white/80 overflow-hidden flex flex-col max-h-[72vh]"
        >
          <Dialog.Title className="sr-only">Поиск по панели</Dialog.Title>
          <div className="flex items-center gap-3 border-b border-black/[0.06] px-4">
            {loading ? <Loader2 className="h-4 w-4 animate-spin text-[#6e6e73]" /> : <Search className="h-4 w-4 text-[#6e6e73]" />}
            <input
              autoFocus
              value={q}
              onChange={e => setQ(e.target.value)}
              placeholder="Имя, телефон, мероприятие, задача или раздел…"
              className="flex-1 bg-transparent py-4 text-[15px] text-[#111] outline-none placeholder:text-[#86868b]"
            />
            <kbd className="hidden sm:inline rounded-md border border-black/10 px-1.5 py-px text-[10px] text-[#6e6e73]">Esc</kbd>
          </div>

          <div ref={listRef} className="overflow-y-auto py-1.5">
            {q.trim().length >= 2 && !loading && results.length === 0 && (
              <p className="px-4 py-3 text-[13px] text-[#545458]">Ничего не нашли по «{q.trim()}». Проверьте написание или поищите по телефону.</p>
            )}
            {groups.map(g => (
              <div key={g.key} className="py-1">
                <p className="px-4 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#6e6e73]">{g.label}</p>
                {g.items.map(it => {
                  index++;
                  const i = index;
                  const isActive = i === active;
                  const Icon = it.icon;
                  return (
                    <div
                      key={it.key}
                      data-index={i}
                      role="option"
                      aria-selected={isActive}
                      onMouseMove={() => { if (!isActive) setActive(i); }}
                      onClick={() => go(it)}
                      className={cn("mx-1.5 flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2", isActive && "bg-black/[0.05]")}
                    >
                      <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
                        it.kind === "action" ? "bg-[#111] text-white" : "bg-black/[0.05] text-[#3f3f44]")}>
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-[#111]">{it.title}</span>
                        {it.subtitle && <span className="block truncate text-[12px] text-[#545458]">{it.subtitle}</span>}
                      </span>
                      {it.kind === "user" && (
                        <span className={cn("flex shrink-0 gap-1", !isActive && "hidden sm:flex sm:opacity-0")}>
                          <button type="button" onClick={e => { e.stopPropagation(); extend(it); }}
                            title="Продлить членство (Shift+Enter)"
                            className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[11px] font-medium text-[#3f3f44] shadow-[0_0_0_1px_rgba(0,0,0,0.08)] hover:bg-black/[0.04]">
                            <CalendarClock className="h-3 w-3" />Продлить
                          </button>
                          {canWrite && (
                            <button type="button" onClick={e => { e.stopPropagation(); void writeTo(it); }}
                              title="Написать в диалогах (Alt+Enter)"
                              className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[11px] font-medium text-[#3f3f44] shadow-[0_0_0_1px_rgba(0,0,0,0.08)] hover:bg-black/[0.04]">
                              <MessageSquare className="h-3 w-3" />Написать
                            </button>
                          )}
                        </span>
                      )}
                      {isActive && it.kind !== "user" && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-[#86868b]" />}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          <div className="hidden sm:flex items-center gap-4 border-t border-black/[0.06] px-4 py-2 text-[11px] text-[#6e6e73]">
            <span><kbd className="font-sans">↑↓</kbd> выбрать</span>
            <span><kbd className="font-sans">Enter</kbd> открыть</span>
            <span><kbd className="font-sans">Shift+Enter</kbd> продлить</span>
            {canWrite && <span><kbd className="font-sans">Alt+Enter</kbd> написать</span>}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
