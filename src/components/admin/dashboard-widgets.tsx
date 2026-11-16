"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight, ChevronDown, Inbox, Search, UserPlus, ListPlus, CalendarPlus, Send, CalendarClock,
  Check, Plus, Wallet, Clock3, Hourglass,
} from "lucide-react";
import { CardLink, useCards } from "@/components/admin/pipeline/card-provider";
import { notify } from "@/components/ui/feedback";

// ── Быстрые действия ──────────────────────────────────────────────────────────

interface FoundUser { id: string; firstName: string; lastName: string | null; username: string | null; phone: string | null; isStaff: boolean }

/**
 * То, ради чего чаще всего открывают панель: найти человека и что-то завести.
 * Поиск открывает карточку прямо поверх дашборда, кнопки — формы в разделах.
 */
export function QuickActions({ expiredCount }: { expiredCount: number }) {
  const { openCard } = useCards();
  const [q, setQ] = useState("");
  const [people, setPeople] = useState<FoundUser[] | null>(null);
  const [open, setOpen] = useState(false);
  const loading = useRef(false);

  // Список людей грузим при первом фокусе: на дашборд заходят и без поиска
  const ensureLoaded = async () => {
    if (people || loading.current) return;
    loading.current = true;
    try {
      const r = await fetch("/api/users");
      if (r.ok) setPeople(await r.json());
    } finally { loading.current = false; }
  };

  const hits = useMemo(() => {
    const s = q.trim().toLowerCase().replace(/^@/, "");
    if (!s || !people) return [];
    const digits = s.replace(/\D/g, "");
    return people.filter(u =>
      `${u.firstName} ${u.lastName ?? ""}`.toLowerCase().includes(s) ||
      (u.username ?? "").toLowerCase().includes(s) ||
      (digits.length >= 4 && (u.phone ?? "").replace(/\D/g, "").includes(digits))
    ).slice(0, 7);
  }, [q, people]);

  const actions = [
    { href: "/users?add=1", icon: UserPlus, label: "Резидент" },
    // Задача заводится тут же, в блоке «Задачи» ниже — туда и ставим курсор
    { href: "#dash-new-task", icon: ListPlus, label: "Задача" },
    { href: "/events?new=1", icon: CalendarPlus, label: "Мероприятие" },
    { href: "/broadcasts?new=1", icon: Send, label: "Рассылка" },
  ];

  return (
    // relative z-20: у .surface есть backdrop-filter — каждая карточка свой слой,
    // и без этого выдача поиска уходила под карточки ниже («Входящие», «Задачи»)
    <div className="surface relative z-20 p-2.5 flex flex-col md:flex-row gap-2">
      <div className="relative flex-1 min-w-0">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#86868b]" />
        <input
          value={q}
          onChange={e => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => { ensureLoaded(); setOpen(true); }}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={e => {
            if (e.key === "Enter" && hits[0]) { openCard("user", hits[0].id); setQ(""); setOpen(false); }
            if (e.key === "Escape") setOpen(false);
          }}
          placeholder="Найти человека: имя, @ник или телефон"
          className="w-full h-9 rounded-xl bg-black/[0.035] pl-8 pr-3 text-[13px] outline-none focus:bg-black/[0.05] placeholder:text-[#86868b]"
        />
        {open && q.trim() && (
          <div className="absolute left-0 right-0 top-10 z-30 rounded-xl bg-white shadow-xl shadow-black/10 border border-black/[0.06] overflow-hidden">
            {!people ? (
              <p className="px-3 py-2.5 text-[12px] text-[#6e6e73]">Ищу…</p>
            ) : hits.length === 0 ? (
              <p className="px-3 py-2.5 text-[12px] text-[#6e6e73]">Никого не нашли</p>
            ) : hits.map(u => (
              <button key={u.id} type="button"
                onMouseDown={e => { e.preventDefault(); openCard("user", u.id); setQ(""); setOpen(false); }}
                className="w-full text-left flex items-center gap-2.5 px-3 py-2 hover:bg-black/[0.04]">
                <span className="w-6 h-6 rounded-full bg-[#f0f0f0] text-[10px] font-bold text-[#3f3f44] flex items-center justify-center shrink-0">
                  {u.firstName[0]}{u.lastName?.[0] ?? ""}
                </span>
                <span className="flex-1 min-w-0 text-[13px] text-[#111] truncate">
                  {u.firstName} {u.lastName ?? ""}
                  {u.username && <span className="text-[#86868b]"> @{u.username}</span>}
                </span>
                {u.isStaff && <span className="text-[10px] text-[#6e6e73]">сотрудник</span>}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="flex gap-1.5 overflow-x-auto -mx-0.5 px-0.5">
        {actions.map(({ href, icon: Icon, label }) => (
          <Link key={href} href={href}
            onClick={href.startsWith("#") ? e => {
              e.preventDefault();
              const el = document.getElementById(href.slice(1)) as HTMLInputElement | null;
              el?.scrollIntoView({ behavior: "smooth", block: "center" });
              el?.focus({ preventScroll: true });
            } : undefined}
            className="shrink-0 flex items-center gap-1.5 h-9 rounded-xl px-3 text-[13px] font-medium text-[#333] bg-black/[0.035] hover:bg-black/[0.07] transition-colors">
            <Icon className="h-3.5 w-3.5 text-[#636366]" />{label}
          </Link>
        ))}
        {expiredCount > 0 && (
          <Link href="/users?who=in_club&due=expired"
            title="Список просроченных — отметьте всех и продлите разом"
            className="shrink-0 flex items-center gap-1.5 h-9 rounded-xl px-3 text-[13px] font-medium text-red-700 bg-red-50 hover:bg-red-100 transition-colors">
            <CalendarClock className="h-3.5 w-3.5" />Продлить просроченных · {expiredCount}
          </Link>
        )}
      </div>
    </div>
  );
}

// ── Требует действия ──────────────────────────────────────────────────────────

export interface InboxItem {
  key: string; tone: "critical" | "warn" | "info"; title: string; sub: string;
  card?: { kind: "lead" | "user"; id: string }; href?: string;
  group?: "expired" | "expiring" | "stale" | "waiting"; person?: string;
}

const GROUPS: Record<NonNullable<InboxItem["group"]>, {
  title: (n: number) => string; icon: React.ElementType; tone: InboxItem["tone"]; action: { label: string; href: string }; hint: string;
}> = {
  expired: {
    title: n => `Просрочено членство — ${n} ${plural(n, "человек", "человека", "человек")}`,
    icon: Wallet, tone: "critical", hint: "Отметьте их в списке и продлите разом",
    action: { label: "Продлить", href: "/users?who=in_club&due=expired" },
  },
  expiring: {
    title: n => `Скоро истекает членство — ${n}`,
    icon: Clock3, tone: "warn", hint: "Напомните заранее, пока не просрочили",
    action: { label: "Список", href: "/users?who=in_club&due=expiring" },
  },
  waiting: {
    title: n => `Ждём оплату дольше 5 дней — ${n}`,
    icon: Hourglass, tone: "info", hint: "Напомните или переведите в отказ",
    action: { label: "Воронка", href: "/pipeline" },
  },
  stale: {
    title: n => `Заявки без движения 3+ дня — ${n}`,
    icon: Hourglass, tone: "info", hint: "Назначьте ответственного или закройте",
    action: { label: "Воронка", href: "/pipeline" },
  },
};

/** Однотипное — меньше двух строк незачем схлопывать */
const GROUP_FROM = 3;

type Row = { kind: "item"; item: InboxItem } | { kind: "group"; group: NonNullable<InboxItem["group"]>; items: InboxItem[] };

/**
 * «Требует действия». Единичное и срочное — отдельными строками (чек,
 * встреча, счёт, диалоги). Однотипное — одной строкой с числом, именами и
 * кнопкой, которая ведёт туда, где это делается разом.
 */
export function GroupedInbox({ items }: { items: InboxItem[] }) {
  const [openGroup, setOpenGroup] = useState<string | null>(null);

  const rows = useMemo<Row[]>(() => {
    const counts = new Map<string, number>();
    for (const it of items) if (it.group) counts.set(it.group, (counts.get(it.group) ?? 0) + 1);
    const out: Row[] = [];
    const placed = new Set<string>();
    // Порядок — как пришёл с сервера (по срочности); группа встаёт на место своей первой строки
    for (const it of items) {
      if (it.group && (counts.get(it.group) ?? 0) >= GROUP_FROM) {
        if (placed.has(it.group)) continue;
        placed.add(it.group);
        out.push({ kind: "group", group: it.group, items: items.filter(x => x.group === it.group) });
      } else out.push({ kind: "item", item: it });
    }
    return out;
  }, [items]);

  if (items.length === 0) {
    return (
      <div className="surface px-4 py-3 flex items-center gap-2 text-[13px] text-[#6e6e73]">
        <Inbox className="h-3.5 w-3.5 text-emerald-600" />Ничего не ждёт решения — всё в работе.
      </div>
    );
  }

  const dot = { critical: "bg-red-500", warn: "bg-amber-400", info: "bg-[#c7c7cc]" };
  const cls = "flex items-center gap-3 px-4 py-2 hover:bg-[#fafafa] transition-colors w-full text-left";
  const Single = ({ it, nested }: { it: InboxItem; nested?: boolean }) => {
    const body = (
      <>
        <span className={`w-2 h-2 rounded-full shrink-0 ${nested ? "opacity-0" : dot[it.tone]}`} />
        <div className="flex-1 min-w-0">
          <p className="text-[13px] text-[#111] truncate">{nested && it.person ? it.person : it.title}</p>
          <p className="text-[11px] text-[#6e6e73] truncate">{it.sub}</p>
        </div>
        <ArrowRight className="h-3 w-3 text-[#a1a1a6] shrink-0" />
      </>
    );
    return it.card
      ? <CardLink kind={it.card.kind} id={it.card.id} className={cls}>{body}</CardLink>
      : <Link href={it.href ?? "#"} className={cls}>{body}</Link>;
  };

  const total = rows.length;
  return (
    <div className="surface overflow-hidden">
      <div className="surface-head">
        <p className="font-heading font-bold text-[13px] text-[#111] flex items-center gap-1.5">
          <Inbox className="h-3.5 w-3.5 text-[#111]" />
          Требует действия
          <span className="text-[#6e6e73] font-normal">· {total}</span>
        </p>
      </div>
      <div className="divide-y divide-[#f5f5f5]">
        {rows.map(r => {
          if (r.kind === "item") return <Single key={r.item.key} it={r.item} />;
          const g = GROUPS[r.group];
          const Icon = g.icon;
          const expanded = openGroup === r.group;
          const names = r.items.map(i => i.person).filter(Boolean) as string[];
          return (
            <div key={r.group}>
              <div className="flex items-center gap-3 px-4 py-2.5">
                <span className={`w-2 h-2 rounded-full shrink-0 ${dot[g.tone]}`} />
                <button type="button" onClick={() => setOpenGroup(expanded ? null : r.group)} className="flex-1 min-w-0 text-left group">
                  <p className="text-[13px] font-medium text-[#111] truncate flex items-center gap-1.5">
                    <Icon className="h-3.5 w-3.5 text-[#6e6e73] shrink-0" />{g.title(r.items.length)}
                    <ChevronDown className={`h-3.5 w-3.5 text-[#86868b] group-hover:text-[#111] transition-transform ${expanded ? "" : "-rotate-90"}`} />
                  </p>
                  <p className="text-[11px] text-[#6e6e73] truncate">
                    {names.slice(0, 3).join(", ")}{names.length > 3 ? ` и ещё ${names.length - 3}` : ""} · {g.hint}
                  </p>
                </button>
                <Link href={g.action.href}
                  className="shrink-0 rounded-lg px-2.5 py-1 text-[12px] font-medium bg-[#111] text-white hover:bg-black/80 transition-colors">
                  {g.action.label}
                </Link>
              </div>
              {expanded && (
                <div className="bg-black/[0.015] max-h-72 overflow-y-auto divide-y divide-[#f5f5f5]">
                  {r.items.map(it => <Single key={it.key} it={it} nested />)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Задачи ────────────────────────────────────────────────────────────────────

export interface DashTask {
  id: string; title: string; dueAt: string | null; priority: string;
  assignee: string; mine: boolean;
  about: { kind: "user" | "lead"; id: string; name: string } | null;
}

const mskDayIdx = (d: Date) => {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  return Math.floor(Date.parse(`${p}T00:00:00Z`) / 86_400_000);
};

function dueLabel(dueAt: string | null, today: number): { text: string; tone: "red" | "amber" | "grey" } {
  if (!dueAt) return { text: "без срока", tone: "grey" };
  const d = mskDayIdx(new Date(dueAt)) - today;
  if (d < 0) return { text: `просрочено ${-d} дн.`, tone: "red" };
  if (d === 0) return { text: "сегодня", tone: "amber" };
  if (d === 1) return { text: "завтра", tone: "grey" };
  return { text: new Date(dueAt).toLocaleDateString("ru-RU", { day: "numeric", month: "short", timeZone: "Europe/Moscow" }), tone: "grey" };
}

/**
 * Задачи вместо сводки «у кого сколько»: сами задачи — просроченные, на
 * сегодня и на неделю, — с галочкой «готово» и строкой для новой задачи.
 */
export function TasksCard({ tasks, scope, staff, onChanged }: {
  tasks: DashTask[];
  scope?: { all: boolean; linked: boolean };
  staff: Array<{ id: string; name: string }>;
  onChanged: () => void;
}) {
  const [onlyMine, setOnlyMine] = useState(false);
  const [done, setDone] = useState<Set<string>>(() => new Set());
  const [title, setTitle] = useState("");
  const [due, setDue] = useState<"today" | "tomorrow" | "week" | "none">("today");
  const [assignee, setAssignee] = useState("");
  const [saving, setSaving] = useState(false);
  const today = mskDayIdx(new Date());

  const canWork = !scope || scope.all || scope.linked;
  const list = tasks.filter(t => !done.has(t.id) && (!onlyMine || t.mine));
  const overdue = list.filter(t => t.dueAt && mskDayIdx(new Date(t.dueAt)) < today).length;

  const complete = async (id: string) => {
    setDone(s => new Set(s).add(id));
    const r = await fetch(`/api/tasks/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ done: true }) });
    if (!r.ok) {
      setDone(s => { const n = new Set(s); n.delete(id); return n; });
      notify("Не удалось закрыть задачу");
      return;
    }
    onChanged();
  };

  const add = async () => {
    const t = title.trim();
    if (!t) return;
    const day = new Date(Date.now() + ({ today: 0, tomorrow: 1, week: 7, none: 0 }[due]) * 86_400_000);
    const iso = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(day);
    setSaving(true);
    const r = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: t, dueAt: due === "none" ? null : iso, assigneeId: assignee || undefined }),
    });
    setSaving(false);
    if (!r.ok) { notify(`Не удалось добавить задачу\n\n${(await r.json().catch(() => null))?.error ?? r.status}`); return; }
    setTitle("");
    onChanged();
  };

  const toneCls = { red: "text-red-600 bg-red-50", amber: "text-amber-700 bg-amber-50", grey: "text-[#6e6e73] bg-black/[0.04]" };

  return (
    <div className="surface overflow-hidden flex flex-col">
      <div className="surface-head">
        <p className="font-heading font-bold text-[13px] text-[#111]">
          Задачи
          {list.length > 0 && <span className="text-[#6e6e73] font-normal ml-1.5">{list.length}{overdue > 0 && <span className="text-red-600"> · {overdue} просрочено</span>}</span>}
        </p>
        <div className="flex items-center gap-2">
          {scope?.all && (
            <div className="flex rounded-lg bg-black/[0.04] p-0.5 text-[11px]">
              {([[false, "Все"], [true, "Мои"]] as const).map(([v, l]) => (
                <button key={l} onClick={() => setOnlyMine(v)}
                  className={`px-2 py-0.5 rounded-md ${onlyMine === v ? "bg-white text-[#111] shadow-sm" : "text-[#636366]"}`}>{l}</button>
              ))}
            </div>
          )}
          <Link href="/tasks" className="flex items-center gap-1 text-[10px] text-[#6e6e73] hover:text-[#111] transition-colors uppercase tracking-wider">
            Доска <ArrowRight className="h-2.5 w-2.5" />
          </Link>
        </div>
      </div>

      {!canWork ? (
        <p className="text-[11px] text-[#6e6e73] px-4 py-5">Ваш аккаунт не привязан к сотруднику — попросите супер-админа в «Администраторах»</p>
      ) : (
        <>
          {/* Новая задача в одну строку: название, когда, кому */}
          <form onSubmit={e => { e.preventDefault(); add(); }} className="flex flex-wrap items-center gap-1.5 px-3 py-2 border-b border-black/[0.05]">
            <Plus className="h-3.5 w-3.5 text-[#86868b] shrink-0" />
            <input id="dash-new-task" value={title} onChange={e => setTitle(e.target.value)} placeholder="Новая задача — Enter, чтобы добавить"
              className="flex-1 min-w-[160px] h-8 bg-transparent text-[13px] outline-none placeholder:text-[#86868b]" />
            <select value={due} onChange={e => setDue(e.target.value as typeof due)} aria-label="Срок"
              className="h-7 rounded-lg bg-black/[0.04] px-1.5 text-[12px] text-[#3f3f44] outline-none">
              <option value="today">сегодня</option>
              <option value="tomorrow">завтра</option>
              <option value="week">через неделю</option>
              <option value="none">без срока</option>
            </select>
            {scope?.all && staff.length > 0 && (
              <select value={assignee} onChange={e => setAssignee(e.target.value)} aria-label="Кому"
                className="h-7 max-w-[130px] rounded-lg bg-black/[0.04] px-1.5 text-[12px] text-[#3f3f44] outline-none">
                <option value="">общая</option>
                {staff.map(st => <option key={st.id} value={st.id}>{st.name}</option>)}
              </select>
            )}
            {title.trim() && (
              <button type="submit" disabled={saving} className="h-7 rounded-lg bg-[#111] text-white px-2.5 text-[12px] font-medium disabled:opacity-50">
                {saving ? "…" : "Добавить"}
              </button>
            )}
          </form>

          {list.length === 0 ? (
            <p className="text-[11px] text-[#a1a1a6] text-center py-6">На неделю задач нет</p>
          ) : (
            <div className="divide-y divide-[#f5f5f5] max-h-[340px] overflow-y-auto">
              {list.map(t => {
                const d = dueLabel(t.dueAt, today);
                return (
                  <div key={t.id} className="flex items-center gap-2.5 px-3 py-2 hover:bg-[#fafafa]">
                    <button type="button" onClick={() => complete(t.id)} title="Готово" aria-label={`Готово: ${t.title}`}
                      className="group w-[18px] h-[18px] rounded-full border border-black/20 hover:border-emerald-500 hover:bg-emerald-50 flex items-center justify-center shrink-0">
                      <Check className="h-2.5 w-2.5 text-emerald-600 opacity-0 group-hover:opacity-100" />
                    </button>
                    <div className="flex-1 min-w-0">
                      <Link href="/tasks" className="block text-[13px] text-[#111] truncate hover:underline">
                        {t.priority === "urgent" && <span className="text-red-600 mr-1">!</span>}{t.title}
                      </Link>
                      <p className="text-[11px] text-[#6e6e73] truncate">
                        {t.about && (
                          <CardLink kind={t.about.kind} id={t.about.id} className="hover:text-[#111] hover:underline">{t.about.name}</CardLink>
                        )}
                        {t.about && t.assignee && " · "}
                        {t.assignee || (!t.about ? "общая" : "")}
                      </p>
                    </div>
                    <span className={`shrink-0 rounded-full px-1.5 py-px text-[10px] font-medium ${toneCls[d.tone]}`}>{d.text}</span>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}
