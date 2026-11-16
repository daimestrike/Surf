"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Plus, Check, CalendarClock, MessageSquare, Paperclip, MoreHorizontal, Search, Pencil, Trash2,
  ArrowLeft, ArrowRight, CircleCheck, UserRound, Loader2, ListChecks, Flag, Columns3, CalendarRange, Undo2, CalendarX2, ExternalLink, BarChart3, User, Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHelp } from "@/components/ui/page-help";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { type PickableResident } from "@/components/admin/resident-picker";
import { useCards } from "@/components/admin/pipeline/card-provider";
import { useNow } from "@/components/admin/pipeline/types";
import { TaskDialog, type Board, type BoardColumn, type Person, type Staff } from "@/components/admin/tasks/task-dialog";
import { TaskStats } from "@/components/admin/tasks/task-stats";
import { cn } from "@/lib/utils";
import { mskParts } from "@/lib/msk";
import { DUE_BUCKETS, PRIORITY_INFO, bucketOf, dueForBucket, hasTime, shiftDue, type DueBucket } from "@/lib/task-due";

interface Scope { role: string; all: boolean; staff: { id: string; name: string } | null }
interface Card {
  id: string; title: string; kind: string; dueAt: string | null; doneAt: string | null; createdAt: string;
  column: string | null; position: number; description: string; priority: string;
  assignee: Staff | null; user: Person | null; lead: Person | null; members: Person[];
  _count: { comments: number; files: number };
}

const personName = (p: Person) => `${p.firstName} ${p.lastName ?? ""}`.trim();
const initials = (name: string) => name.split(/\s+/).map(w => w[0]).slice(0, 2).join("").toUpperCase();
const mskDay = (d: Date) => { const p = mskParts(d); return Math.floor(Date.UTC(p.year, p.month, p.day) / 86_400_000); };
const KIND_LABEL: Record<string, string> = { onboarding: "внедрение", coffee_offer: "кофе", event_offer: "мероприятие", payment_reminder: "оплата" };

/** Срок на карточке: «сегодня 18:00», «12 окт», красным — если прошёл */
function Due({ iso, done, now }: { iso: string; done: boolean; now: number }) {
  const d = new Date(iso);
  const today = mskDay(new Date(now));
  const day = mskDay(d);
  const p = mskParts(d);
  const time = hasTime(d) ? ` ${String(p.hours).padStart(2, "0")}:${String(p.minutes).padStart(2, "0")}` : "";
  const text = day === today ? `сегодня${time}` : day === today + 1 ? `завтра${time}` : `${d.toLocaleDateString("ru-RU", { day: "numeric", month: "short", timeZone: "Europe/Moscow" })}${time}`;
  const overdue = !done && d.getTime() < now;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px]",
      done ? "bg-black/[0.04] text-[#86868b]" : overdue ? "bg-red-50 text-red-600" : day === today ? "bg-amber-50 text-amber-700" : "bg-black/[0.04] text-[#545458]")}>
      <CalendarClock className="h-3 w-3" />{text}
    </span>
  );
}

function Avatar({ name, className }: { name: string; className?: string }) {
  return <span title={name} className={cn("h-6 w-6 rounded-full bg-[#111] text-white text-[9.5px] font-semibold flex items-center justify-center ring-2 ring-white", className)}>{initials(name)}</span>;
}

/** Быстрые действия с карточкой — без открытия окна: срок, срочность, готово */
function CardMenu({ t, onPatch, onOpen }: { t: Card; onPatch: (body: Record<string, unknown>) => void; onOpen: () => void }) {
  return (
    <Menu trigger={
      <button onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()} aria-label="Быстрые действия"
        className="h-6 w-6 shrink-0 flex items-center justify-center rounded-md text-[#86868b] opacity-0 group-hover:opacity-100 focus:opacity-100 data-[state=open]:opacity-100 hover:bg-black/[0.05] hover:text-[#111]">
        <MoreHorizontal className="h-3.5 w-3.5" />
      </button>
    }>
      <MenuItem icon={ExternalLink} onSelect={onOpen}>Открыть</MenuItem>
      <MenuItem icon={t.doneAt ? Undo2 : Check} onSelect={() => onPatch({ done: !t.doneAt })}>{t.doneAt ? "Вернуть в работу" : "Выполнено"}</MenuItem>
      <MenuSeparator />
      <MenuItem icon={CalendarClock} onSelect={() => onPatch({ dueAt: dueForBucket("today", t.dueAt) })}>Срок: сегодня</MenuItem>
      <MenuItem icon={CalendarClock} onSelect={() => onPatch({ dueAt: dueForBucket("tomorrow", t.dueAt) })}>Срок: завтра</MenuItem>
      <MenuItem icon={CalendarClock} onSelect={() => onPatch({ dueAt: shiftDue(t.dueAt, 7) })} hint={t.dueAt ? "на неделю позже прежнего срока" : undefined}>Перенести на неделю</MenuItem>
      {t.dueAt && <MenuItem icon={CalendarX2} onSelect={() => onPatch({ dueAt: null })}>Убрать срок</MenuItem>}
      <MenuSeparator />
      {(["urgent", "normal", "low"] as const).filter(p => p !== (t.priority || "normal")).map(p => (
        <MenuItem key={p} icon={Flag} onSelect={() => onPatch({ priority: p })}>{PRIORITY_INFO[p].label}</MenuItem>
      ))}
    </Menu>
  );
}

function TaskCard({ t, dragging, now, onPointerDown, onToggle, onPatch, onOpen }: {
  t: Card; dragging: boolean; now: number;
  onPointerDown: (e: React.PointerEvent) => void; onToggle: () => void;
  onPatch: (body: Record<string, unknown>) => void; onOpen: () => void;
}) {
  const done = !!t.doneAt;
  const priority = PRIORITY_INFO[t.priority] ? t.priority : "normal";
  const who = t.user ?? t.lead;
  const people = [t.assignee?.name, ...t.members.map(personName).filter(n => n !== t.assignee?.name)].filter(Boolean) as string[];
  return (
    <div data-task={t.id} onPointerDown={onPointerDown}
      className={cn("group rounded-xl bg-white border border-black/[0.06] p-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] cursor-pointer select-none touch-none transition-shadow hover:shadow-[0_2px_8px_rgba(0,0,0,0.08)]",
        // Срочная — с красной кромкой: её видно в колонке издалека
        priority === "urgent" && !done && "border-l-[3px] border-l-red-500",
        dragging && "opacity-30")}>
      <div className="flex items-start gap-2">
        <button onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); onToggle(); }}
          title={done ? "Вернуть в работу" : "Отметить выполненной"}
          className={cn("mt-px h-4 w-4 shrink-0 rounded-full border-[1.5px] flex items-center justify-center transition-colors",
            done ? "border-emerald-500 bg-emerald-500 text-white" : "border-black/20 opacity-60 group-hover:opacity-100 hover:border-emerald-500")}>
          {done && <Check className="h-2.5 w-2.5" />}
        </button>
        <p className={cn("min-w-0 flex-1 text-[13px] leading-snug break-words", done ? "text-[#86868b] line-through" : "text-[#111]")}>{t.title}</p>
        <CardMenu t={t} onPatch={onPatch} onOpen={onOpen} />
      </div>
      {(who || t.dueAt || t._count.comments > 0 || t._count.files > 0 || KIND_LABEL[t.kind] || people.length > 0 || priority !== "normal") && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-6">
          {priority !== "normal" && !done && (
            <span className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium", PRIORITY_INFO[priority].tone)}>
              <Flag className="h-3 w-3" />{PRIORITY_INFO[priority].label}
            </span>
          )}
          {t.dueAt && <Due iso={t.dueAt} done={done} now={now} />}
          {who && <span className="inline-flex max-w-full items-center gap-1 rounded-md bg-blue-50 px-1.5 py-0.5 text-[11px] text-blue-700 truncate"><UserRound className="h-3 w-3 shrink-0" />{personName(who)}</span>}
          {KIND_LABEL[t.kind] && <span className="rounded-md bg-violet-50 px-1.5 py-0.5 text-[10.5px] text-violet-700">{KIND_LABEL[t.kind]}</span>}
          {t._count.comments > 0 && <span className="inline-flex items-center gap-0.5 text-[11px] text-[#6e6e73]"><MessageSquare className="h-3 w-3" />{t._count.comments}</span>}
          {t._count.files > 0 && <span className="inline-flex items-center gap-0.5 text-[11px] text-[#6e6e73]"><Paperclip className="h-3 w-3" />{t._count.files}</span>}
          {people.length > 0 && <span className="ml-auto flex -space-x-1.5">{people.slice(0, 3).map(n => <Avatar key={n} name={n} />)}</span>}
        </div>
      )}
    </div>
  );
}

/** Новая карточка прямо в колонке: набрал — Enter — следующая */
function Composer({ onCreate }: { onCreate: (title: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!title.trim() || busy) return;
    setBusy(true);
    await onCreate(title.trim());
    setBusy(false); setTitle("");
  };
  if (!open) return (
    <button onClick={() => setOpen(true)} className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-[12.5px] text-[#6e6e73] hover:bg-black/[0.04] hover:text-[#111]">
      <Plus className="h-3.5 w-3.5" />Добавить задачу
    </button>
  );
  return (
    <div className="space-y-1.5">
      <textarea autoFocus rows={2} value={title} onChange={e => setTitle(e.target.value)} placeholder="Что сделать?"
        onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } if (e.key === "Escape") { setOpen(false); setTitle(""); } }}
        className="w-full resize-none rounded-xl border border-black/10 bg-white px-2.5 py-2 text-[13px] outline-none focus:ring-2 focus:ring-black/10" />
      <div className="flex gap-1.5">
        <Button size="sm" onClick={submit} disabled={busy || !title.trim()}>Добавить</Button>
        <Button size="sm" variant="ghost" onClick={() => { setOpen(false); setTitle(""); }}>Отмена</Button>
      </div>
    </div>
  );
}

/**
 * Задачи — доски с колонками и карточками, как в YouGile.
 *
 * Карточки перетаскиваются между колонками и внутри колонки. В карточке —
 * описание с отсылками @ на людей, страницы и действия панели, файлы,
 * обсуждение, срок с датой и временем, ответственный и участники. Задачи
 * автоматики (внедрение, оплата) появляются на первой доске сами.
 */
export default function TasksPage() {
  const router = useRouter();
  const params = useSearchParams();
  const { version } = useCards();
  const [boards, setBoards] = useState<Board[]>([]);
  const [boardId, setBoardId] = useState<string>(() => params.get("board") ?? "");
  const [cards, setCards] = useState<Card[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [residents, setResidents] = useState<PickableResident[]>([]);
  const [scope, setScope] = useState<Scope | null>(null);
  const [q, setQ] = useState("");
  const [who, setWho] = useState("all");
  /**
   * Чьи задачи: у каждого по умолчанию свои — где он ответственный, участник
   * или сам поставил. Супер-админ переключается на «Все» и «Статистику»
   */
  const [mode, setMode] = useState<"mine" | "all" | "stats">(() => {
    const m = params.get("mode");
    return m === "all" || m === "stats" ? m : "mine";
  });
  /** Что показывать: все, только в работе, выполненные, просроченные, срочные */
  const [status, setStatus] = useState<Status>("all");
  /** Колонки доски или группы по срокам — там перетаскивание переносит срок */
  const [view, setView] = useState<"board" | "due">(() => (params.get("view") === "due" ? "due" : "board"));
  const [openId, setOpenId] = useState<string | null>(() => params.get("task"));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState<Card | null>(null);
  const [over, setOver] = useState<{ col: string; index: number } | null>(null);
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);
  const cardsRef = useRef(cards);
  useEffect(() => { cardsRef.current = cards; }, [cards]);
  const now = useNow();

  const board = boards.find(b => b.id === boardId) ?? boards[0];

  const loadBoards = useCallback(async () => {
    const r = await fetch("/api/tasks/boards");
    if (r.ok) setBoards(await r.json());
  }, []);
  const loadCards = useCallback(async () => {
    if (!board) return;
    const r = await fetch(`/api/tasks?board=${board.id}${mode === "all" ? "" : "&mine=1"}`);
    if (r.ok) setCards(await r.json());
    setLoading(false);
  }, [board, mode]);

  useEffect(() => {
    loadBoards();
    fetch("/api/staff").then(r => (r.ok ? r.json() : [])).then(setStaff).catch(() => {});
    fetch("/api/tasks?scope=1").then(r => (r.ok ? r.json() : null)).then(setScope).catch(() => {});
    fetch("/api/users").then(r => (r.ok ? r.json() : []))
      .then((rows: Array<PickableResident & { isDuplicate?: boolean; isStaff?: boolean }>) => setResidents(rows.filter(u => !u.isDuplicate && !u.isStaff)))
      .catch(() => {});
  }, [loadBoards]);
  useEffect(() => { loadCards(); }, [loadCards, version]);

  // Доска и открытая задача — в адресе: ссылкой на задачу можно поделиться,
  // уведомление в Telegram ведёт прямо в неё
  useEffect(() => {
    const p = new URLSearchParams();
    if (board && board.id !== boards[0]?.id) p.set("board", board.id);
    if (view === "due") p.set("view", "due");
    if (mode !== "mine") p.set("mode", mode);
    if (openId) p.set("task", openId);
    const next = p.toString();
    if (next !== params.toString()) router.replace(next ? `/tasks?${next}` : "/tasks", { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board?.id, openId, view, mode]);

  // Фильтры по человеку и поиску — общие; статус считается поверх них,
  // чтобы числа на кнопках статуса были честными
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return cards.filter(t =>
      (!needle || t.title.toLowerCase().includes(needle) || t.description.toLowerCase().includes(needle) || (t.user && personName(t.user).toLowerCase().includes(needle))) &&
      (who === "all" || (who === "none" ? !t.assignee : t.assignee?.id === who || t.members.some(m => m.id === who))));
  }, [cards, q, who]);
  const isOverdue = (t: Card) => !t.doneAt && !!t.dueAt && new Date(t.dueAt).getTime() < now;
  const statusOk = (t: Card, st: Status) =>
    st === "all" ? true : st === "open" ? !t.doneAt : st === "done" ? !!t.doneAt : st === "overdue" ? isOverdue(t) : !t.doneAt && t.priority === "urgent";
  const visible = filtered.filter(t => statusOk(t, status));

  const byColumn = useMemo(() => {
    const m = new Map<string, Card[]>();
    for (const t of visible) if (t.column) m.set(t.column, [...(m.get(t.column) ?? []), t]);
    return m;
  }, [visible]);

  const api = async (url: string, method: string, body?: unknown) => {
    setError("");
    const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!r.ok) { const d = await r.json().catch(() => null); setError(d?.error ?? `HTTP ${r.status}`); return null; }
    return r.json().catch(() => ({}));
  };

  const create = async (col: BoardColumn, title: string) => {
    // Фильтр по сотруднику — новая задача сразу на нём, иначе её не будет видно
    const assigneeId = who !== "all" && who !== "none" ? who : undefined;
    if (await api("/api/tasks", "POST", { title, columnId: col.id, assigneeId })) await loadCards();
  };

  const toggle = async (t: Card) => { if (await api(`/api/tasks/${t.id}`, "PATCH", { done: !t.doneAt })) await loadCards(); };
  const patchCard = async (t: Card, body: Record<string, unknown>) => { if (await api(`/api/tasks/${t.id}`, "PATCH", body)) await loadCards(); };

  /**
   * Перетаскивание на pointer-событиях, как на доске воронки: работает и на
   * тачпаде, и на планшете. Сдвинул на 6px — тянем, без движения — клик,
   * открывающий задачу. Место в колонке — по середине карточек под курсором
   */
  const startDrag = (t: Card, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    // Нажатие в выпадающем меню карточки долетает сюда через портал — это не перетаскивание
    if (!(e.currentTarget as HTMLElement).contains(e.target as Node)) return;
    const mode = view;
    const startX = e.clientX, startY = e.clientY;
    let active = false;
    let target: { col: string; index: number } | null = null;

    const locate = (x: number, y: number) => {
      const colEl = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-col]");
      if (!colEl) return null;
      const items = [...colEl.querySelectorAll<HTMLElement>("[data-task]")].filter(el => el.dataset.task !== t.id);
      const index = items.findIndex(el => { const r = el.getBoundingClientRect(); return y < r.top + r.height / 2; });
      return { col: colEl.dataset.col!, index: index === -1 ? items.length : index };
    };
    const onMove = (ev: PointerEvent) => {
      if (!active) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
        active = true; setDragging(t);
        document.body.style.userSelect = "none"; document.body.style.cursor = "grabbing";
      }
      setGhost({ x: ev.clientX, y: ev.clientY });
      target = locate(ev.clientX, ev.clientY);
      setOver(target);
    };
    const onUp = async () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.body.style.userSelect = ""; document.body.style.cursor = "";
      if (!active) { setOpenId(t.id); return; }
      setDragging(null); setOver(null); setGhost(null);
      if (!target || !board) return;
      // По срокам: группа задаёт новую дату, время суток сохраняется
      if (mode === "due") {
        const bucket = target.col as DueBucket;
        if (bucket === bucketOf(t.dueAt, new Date())) return;
        const dueAt = dueForBucket(bucket, t.dueAt);
        if (dueAt === undefined) return;
        await patchCard(t, { dueAt });
        return;
      }
      const col = board.columns.find(c => c.id === target!.col);
      if (!col) return;
      const rest = cardsRef.current.filter(c => c.column === col.id && c.id !== t.id).sort((a, b) => a.position - b.position);
      const order = [...rest.slice(0, target.index), t, ...rest.slice(target.index)].map(c => c.id);
      // Сразу двигаем на экране, потом сохраняем — без задержки под рукой
      setCards(cs => cs.map(c => {
        const i = order.indexOf(c.id);
        if (i === -1) return c;
        return { ...c, column: col.id, position: i, ...(c.id === t.id ? { doneAt: col.isDone ? (c.doneAt ?? new Date().toISOString()) : null } : {}) };
      }));
      await api(`/api/tasks/${t.id}`, "PATCH", { columnId: col.id, orderedIds: order });
      await loadCards();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const newBoard = async () => {
    const name = prompt("Название доски — например «Мероприятия» или «Маркетинг»");
    if (!name?.trim()) return;
    const b = await api("/api/tasks/boards", "POST", { name });
    if (b) { await loadBoards(); setBoardId(b.id); }
  };
  const renameBoard = async () => {
    if (!board) return;
    const name = prompt("Новое название доски", board.name);
    if (name?.trim() && await api(`/api/tasks/boards/${board.id}`, "PATCH", { name })) await loadBoards();
  };
  const deleteBoard = async () => {
    if (!board || !confirm(`Удалить доску «${board.name}»? Задачи с неё переедут на первую доску.`)) return;
    if (await api(`/api/tasks/boards/${board.id}`, "DELETE")) { setBoardId(""); await loadBoards(); }
  };
  const addColumn = async () => {
    if (!board) return;
    const name = prompt("Название колонки — например «На проверке»");
    if (name?.trim() && await api(`/api/tasks/boards/${board.id}/columns`, "POST", { name })) await loadBoards();
  };
  const columnAction = async (col: BoardColumn, body: Record<string, unknown> | "delete") => {
    if (body === "delete") {
      if (!confirm(`Удалить колонку «${col.name}»? Задачи из неё перейдут в первую колонку.`)) return;
      if (await api(`/api/tasks/columns/${col.id}`, "DELETE")) { await loadBoards(); await loadCards(); }
      return;
    }
    if (await api(`/api/tasks/columns/${col.id}`, "PATCH", body)) { await loadBoards(); await loadCards(); }
  };

  const noAccess = scope && !scope.all && !scope.staff;
  const open = filtered.filter(t => !t.doneAt).length;
  const overdue = filtered.filter(isOverdue).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2 mr-auto">
          <ListChecks className="h-5 w-5 text-[#111]" />
          <h1 className="font-heading font-bold text-[20px] text-[#111] tracking-[-0.02em]">Задачи</h1>
          {mode !== "stats" && <span className="text-[12px] text-[#6e6e73]">{open} открыто{overdue ? <span className="text-red-600"> · {overdue} просрочено</span> : null}</span>}
          <PageHelp title="Задачи" description="Доски с колонками и карточками: кто, что и к какому сроку делает." sections={HELP} />
        </div>
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#86868b]" />
          <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Поиск по задачам" className="h-8 pl-8 w-[190px] text-[12.5px]" />
        </div>
        {scope?.all && (
          <div className="flex rounded-lg border border-black/10 bg-white/80 p-0.5" role="group" aria-label="Чьи задачи">
            {([["mine", "Мои", User], ["all", "Все задачи", Users], ["stats", "Статистика", BarChart3]] as const).map(([key, label, Icon]) => (
              <button key={key} onClick={() => { setMode(key); if (key !== "all") setWho("all"); }}
                className={cn("h-7 px-2.5 inline-flex items-center gap-1.5 rounded-md text-[12px] transition-colors", mode === key ? "bg-[#111] text-white" : "text-[#545458] hover:text-[#111]")}>
                <Icon className="h-3.5 w-3.5" />{label}
              </button>
            ))}
          </div>
        )}
        {scope?.all && mode === "all" && (
          <select value={who} onChange={e => setWho(e.target.value)} className="h-8 rounded-lg border border-black/10 bg-white/80 px-2 text-[12.5px]">
            <option value="all">Все сотрудники</option>
            <option value="none">Без ответственного</option>
            {staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
      </div>

      {/* Доски — вкладками; в меню доски — переименовать и удалить */}
      {mode !== "stats" && <div className="flex items-center gap-1 overflow-x-auto border-b border-black/[0.06]">
        {boards.map(b => (
          <button key={b.id} onClick={() => setBoardId(b.id)}
            className={cn("shrink-0 px-3 py-2 text-[13px] border-b-2 -mb-px transition-colors", b.id === board?.id ? "border-[#111] text-[#111] font-medium" : "border-transparent text-[#6e6e73] hover:text-[#111]")}>
            {b.name}
          </button>
        ))}
        {board && (
          <Menu trigger={<button className="shrink-0 h-7 w-7 flex items-center justify-center rounded-lg text-[#86868b] hover:text-[#111] hover:bg-black/[0.05]" aria-label="Действия с доской"><MoreHorizontal className="h-4 w-4" /></button>}>
            <MenuItem icon={Pencil} onSelect={renameBoard}>Переименовать доску</MenuItem>
            <MenuItem icon={Plus} onSelect={addColumn}>Добавить колонку</MenuItem>
            {scope?.all && boards.length > 1 && <><MenuSeparator /><MenuItem icon={Trash2} danger onSelect={deleteBoard}>Удалить доску</MenuItem></>}
          </Menu>
        )}
        <button onClick={newBoard} className="shrink-0 ml-1 flex items-center gap-1 px-2 py-1.5 text-[12.5px] text-[#6e6e73] hover:text-[#111]"><Plus className="h-3.5 w-3.5" />Доска</button>
      </div>}

      {/* Вид и статус: колонки или сроки; все, в работе, выполненные, просроченные, срочные */}
      {!noAccess && mode !== "stats" && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-black/10 bg-white/80 p-0.5" role="group" aria-label="Вид">
            {([["board", "Колонки", Columns3], ["due", "По срокам", CalendarRange]] as const).map(([key, label, Icon]) => (
              <button key={key} onClick={() => setView(key)}
                className={cn("h-7 px-2.5 inline-flex items-center gap-1.5 rounded-md text-[12px] transition-colors", view === key ? "bg-[#111] text-white" : "text-[#545458] hover:text-[#111]")}>
                <Icon className="h-3.5 w-3.5" />{label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1">
            {STATUSES.map(([key, label]) => {
              const n = key === "all" ? filtered.length : filtered.filter(t => statusOk(t, key)).length;
              const on = status === key;
              return (
                <button key={key} onClick={() => setStatus(key)}
                  className={cn("h-7 px-2.5 rounded-lg text-[12px] transition-colors", on ? "bg-[#111] text-white" : "text-[#545458] hover:bg-black/[0.05] hover:text-[#111]")}>
                  {label} <span className={cn("tabular-nums", on ? "text-white/60" : key === "overdue" && n ? "text-red-600" : key === "urgent" && n ? "text-red-600" : "text-[#86868b]")}>{n}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {noAccess && (
        <div className="surface p-5 text-[13px] text-[#3f3f44]">
          Ваш аккаунт не привязан к сотруднику клуба, поэтому задач не видно. Попросите супер-админа указать сотрудника в разделе «Администраторы».
        </div>
      )}
      {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-[12.5px] text-red-700">{error}</p>}
      {/* Пустые «Мои» у супер-админа — скорее всего, задачи просто не на нём */}
      {!loading && mode === "mine" && scope?.all && cards.length === 0 && (
        <p className="rounded-xl bg-black/[0.03] px-3 py-2 text-[12.5px] text-[#3f3f44]">
          Здесь ваши задачи: где вы ответственный или участник и которые вы поставили. Задачи всей команды — <button onClick={() => setMode("all")} className="underline underline-offset-2">«Все задачи»</button>.
        </p>
      )}

      {mode === "stats" && scope?.all ? (
        <TaskStats onOpen={setOpenId} onPickPerson={id => { setMode("all"); setWho(id ?? "none"); }} />
      ) : !board || loading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-[#86868b]" /></div>
      ) : !noAccess && view === "due" ? (
        <DueView cards={visible} now={now} over={over?.col ?? null} dragging={dragging}
          onPointerDown={startDrag} onToggle={toggle} onPatch={patchCard} onOpen={setOpenId} />
      ) : !noAccess && (
        <div className="-mx-5 lg:-mx-6 px-5 lg:px-6 overflow-x-auto pb-3">
          <div className="flex gap-3 items-start min-w-max">
            {board.columns.map((col, ci) => {
              const list = (byColumn.get(col.id) ?? []).slice().sort((a, b) => a.position - b.position || b.createdAt.localeCompare(a.createdAt));
              const shown = list.filter(t => t.id !== dragging?.id);
              const slot = over?.col === col.id ? over.index : -1;
              return (
                <div key={col.id} data-col={col.id}
                  className={cn("w-[280px] shrink-0 rounded-2xl flex flex-col max-h-[calc(100vh-210px)] transition-colors",
                    slot !== -1 ? "bg-black/[0.06]" : "bg-black/[0.03]")}>
                  <div className="flex items-center gap-2 px-3 pt-2.5 pb-2">
                    {col.isDone && <CircleCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" />}
                    <span className="text-[12.5px] font-semibold text-[#1d1d1f] truncate">{col.name}</span>
                    <span className="text-[11.5px] text-[#86868b] tabular-nums">{list.length}</span>
                    <span className="ml-auto" />
                    <Menu trigger={<button className="h-6 w-6 flex items-center justify-center rounded-md text-[#86868b] hover:text-[#111] hover:bg-black/[0.05]" aria-label={`Действия с колонкой ${col.name}`}><MoreHorizontal className="h-3.5 w-3.5" /></button>}>
                      <MenuItem icon={Pencil} onSelect={() => { const name = prompt("Название колонки", col.name); if (name?.trim()) columnAction(col, { name }); }}>Переименовать</MenuItem>
                      <MenuItem icon={CircleCheck} onSelect={() => columnAction(col, { isDone: !col.isDone })}
                        hint={col.isDone ? "Карточки здесь перестанут считаться выполненными" : "Перенос сюда отмечает задачу выполненной"}>
                        {col.isDone ? "Не считать выполненными" : "Здесь — выполненные"}
                      </MenuItem>
                      {ci > 0 && <MenuItem icon={ArrowLeft} onSelect={() => columnAction(col, { dir: -1 })}>Сдвинуть левее</MenuItem>}
                      {ci < board.columns.length - 1 && <MenuItem icon={ArrowRight} onSelect={() => columnAction(col, { dir: 1 })}>Сдвинуть правее</MenuItem>}
                      {board.columns.length > 1 && <><MenuSeparator /><MenuItem icon={Trash2} danger onSelect={() => columnAction(col, "delete")}>Удалить колонку</MenuItem></>}
                    </Menu>
                  </div>
                  <div className="flex-1 overflow-y-auto px-2 space-y-2 min-h-[40px]">
                    {shown.map((t, i) => (
                      <div key={t.id}>
                        {slot === i && <div className="h-1 rounded-full bg-[#111]/30 mb-2" />}
                        <TaskCard t={t} dragging={false} now={now} onPointerDown={e => startDrag(t, e)} onToggle={() => toggle(t)} onPatch={b => patchCard(t, b)} onOpen={() => setOpenId(t.id)} />
                      </div>
                    ))}
                    {slot !== -1 && slot >= shown.length && <div className="h-1 rounded-full bg-[#111]/30" />}
                  </div>
                  <div className="p-2">
                    <Composer onCreate={title => create(col, title)} />
                  </div>
                </div>
              );
            })}
            <button onClick={addColumn} className="w-[200px] shrink-0 h-11 rounded-2xl border-2 border-dashed border-black/10 text-[12.5px] text-[#6e6e73] hover:text-[#111] hover:border-black/20 flex items-center justify-center gap-1.5">
              <Plus className="h-3.5 w-3.5" />Колонка
            </button>
          </div>
        </div>
      )}

      {dragging && ghost && (
        <div className="fixed z-[60] pointer-events-none w-[260px] rotate-[2deg] rounded-xl bg-white p-2.5 shadow-2xl border border-black/[0.06]" style={{ left: ghost.x + 10, top: ghost.y - 14 }}>
          <p className="text-[13px] text-[#111] line-clamp-2">{dragging.title}</p>
        </div>
      )}

      {openId && boards.length > 0 && (
        <TaskDialog taskId={openId} boards={boards} staff={staff} residents={residents}
          onClose={() => setOpenId(null)} onChanged={loadCards} />
      )}
    </div>
  );
}

type Status = "all" | "open" | "done" | "overdue" | "urgent";
const STATUSES: ReadonlyArray<readonly [Status, string]> = [
  ["all", "Все"], ["open", "В работе"], ["done", "Выполнено"], ["overdue", "Просрочено"], ["urgent", "Срочные"],
];

/**
 * Задачи по срокам: просрочено, сегодня, завтра, неделя… Перетащил задачу
 * в «Завтра» — срок перенёсся на завтра с тем же временем. Выполненные здесь
 * не показываем: срок у них уже ничего не значит
 */
function DueView({ cards, now, over, dragging, onPointerDown, onToggle, onPatch, onOpen }: {
  cards: Card[]; now: number; over: string | null; dragging: Card | null;
  onPointerDown: (t: Card, e: React.PointerEvent) => void; onToggle: (t: Card) => void;
  onPatch: (t: Card, body: Record<string, unknown>) => void; onOpen: (id: string) => void;
}) {
  const at = new Date(now);
  const open = cards.filter(t => !t.doneAt);
  const groups = DUE_BUCKETS.map(b => ({
    ...b,
    list: open.filter(t => bucketOf(t.dueAt, at) === b.key)
      // Внутри группы — по сроку, срочные выше при равном
      .sort((x, y) => (x.dueAt ?? "").localeCompare(y.dueAt ?? "") || (x.priority === "urgent" ? -1 : 0) - (y.priority === "urgent" ? -1 : 0)),
    droppable: dueForBucket(b.key, null, at) !== undefined,
  })).filter(g => g.list.length > 0 || g.droppable);

  return (
    <div className="-mx-5 lg:-mx-6 px-5 lg:px-6 overflow-x-auto pb-3">
      <div className="flex gap-3 items-start min-w-max">
        {groups.map(g => (
          <div key={g.key} data-col={g.key}
            className={cn("w-[260px] shrink-0 rounded-2xl flex flex-col max-h-[calc(100vh-250px)] transition-colors",
              over === g.key && g.droppable ? "bg-black/[0.07] ring-2 ring-[#111]/15" : g.key === "overdue" && g.list.length ? "bg-red-50/60" : "bg-black/[0.03]",
              dragging && !g.droppable && "opacity-50")}>
            <div className="flex items-center gap-2 px-3 pt-2.5 pb-2">
              <span className={cn("text-[12.5px] font-semibold", g.tone)}>{g.label}</span>
              <span className="text-[11.5px] text-[#86868b] tabular-nums">{g.list.length}</span>
            </div>
            <div className="flex-1 overflow-y-auto px-2 pb-2 space-y-2 min-h-[48px]">
              {g.list.map(t => (
                <TaskCard key={t.id} t={t} dragging={dragging?.id === t.id} now={now}
                  onPointerDown={e => onPointerDown(t, e)} onToggle={() => onToggle(t)}
                  onPatch={b => onPatch(t, b)} onOpen={() => onOpen(t.id)} />
              ))}
              {!g.list.length && <p className="py-3 text-center text-[11px] text-[#a1a1a6]">{dragging ? "отпустите — срок перенесётся" : "пусто"}</p>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const HELP = [
  { icon: "👤", title: "Мои и все задачи", body: "У каждого по умолчанию открыты «Мои» — задачи, где он ответственный или участник, и те, что он поставил сам. Супер-админ переключается на «Все задачи» (с фильтром по сотруднику) и «Статистику»: кто сколько выполнил, процент выполнения и в срок, что просрочено, среднее время и лента — кто что и когда закрыл." },
  { icon: "🗂️", title: "Доски и колонки", body: "Заведите доску на каждое направление — «Клуб», «Мероприятия», «Маркетинг». Колонки настраиваются в меню «⋯» у колонки: переименовать, сдвинуть, отметить «здесь — выполненные». Задачи, которые ставит система (внедрение, оплата), появляются на первой доске." },
  { icon: "🖱️", title: "Перетаскивание", body: "Тяните карточку в другую колонку или выше-ниже в своей. Перенос в колонку «готово» отмечает задачу выполненной. Кружок слева от названия — отметить быстро." },
  { icon: "@", title: "Упоминания и отсылки", body: "В описании и комментариях наберите @ — появится список: сотрудники (получат сообщение в Telegram и станут участниками), резиденты, заявки, мероприятия, группы, все страницы панели и готовые действия: «Создать рассылку», «Заканчивается членство», «Не вошли в бот»." },
  { icon: "📎", title: "Файлы и комментарии", body: "К задаче и к каждому комментарию можно приложить картинки, PDF, таблицы, презентации, архивы — до 25 МБ. Картинки видны прямо в обсуждении." },
  { icon: "🚩", title: "Срочность и статус", body: "У задачи три уровня: «Срочно» (красная кромка и метка), «Обычно», «Не срочно». Кнопки над доской показывают все задачи, только в работе, выполненные, просроченные или срочные — с числом в каждой группе." },
  { icon: "📆", title: "По срокам и перенос", body: "Вид «По срокам» раскладывает задачи на «Просрочено», «Сегодня», «Завтра», «На этой неделе» и дальше. Перетащите задачу в другую группу — срок перенесётся, время суток сохранится. Быстро перенести можно и из меню «⋯» на карточке: на сегодня, на завтра, на неделю." },
  { icon: "⏰", title: "Срок, ответственный, участники", body: "Срок — дата и время по Москве; просроченные горят красным. Ответственному приходит сообщение в Telegram. Участники видят задачу, даже если делают её не они." },
  { icon: "🔗", title: "Ссылка на задачу", body: "Адрес открытой задачи можно скопировать и отправить — откроется сразу она. По этой же ссылке ведут уведомления об упоминаниях." },
];
