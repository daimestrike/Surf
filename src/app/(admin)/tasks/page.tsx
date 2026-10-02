"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Plus, Trash2, CalendarClock, UserRound, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHelp } from "@/components/ui/page-help";
import { ResidentPicker, type PickableResident } from "@/components/admin/resident-picker";
import { useCards } from "@/components/admin/pipeline/card-provider";
import { cn } from "@/lib/utils";
import { mskParts } from "@/lib/msk";

interface Staff { id: string; name: string; telegramId: string | null }
interface Scope { role: string; all: boolean; staff: { id: string; name: string } | null }
interface Person { id: string; firstName: string; lastName: string | null }
interface Task {
  id: string; title: string; message: string; kind: string; dueAt: string | null; doneAt: string | null; createdAt: string;
  assignee: Staff | null; user: (Person & { stage: string }) | null; lead: (Person & { status: string }) | null;
}

/** Ключ localStorage: раздел помнит, чьи задачи смотрели в прошлый раз */
const FILTER_KEY = "tasks.assignee";

type Bucket = "overdue" | "today" | "week" | "later" | "nodate";
const BUCKETS: Array<{ key: Bucket; label: string; tone: string }> = [
  { key: "overdue", label: "Просрочено", tone: "text-red-600" },
  { key: "today", label: "Сегодня", tone: "text-amber-700" },
  { key: "week", label: "На этой неделе", tone: "text-[#111]" },
  { key: "later", label: "Позже", tone: "text-[#555]" },
  { key: "nodate", label: "Без срока", tone: "text-[#888]" },
];

const mskDay = (d: Date) => { const p = mskParts(d); return Math.floor(Date.UTC(p.year, p.month, p.day) / 86_400_000); };

function bucketOf(t: Task, today: number): Bucket {
  if (!t.dueAt) return "nodate";
  const d = mskDay(new Date(t.dueAt));
  if (d < today) return "overdue";
  if (d === today) return "today";
  if (d <= today + 7) return "week";
  return "later";
}

const personName = (p: Person) => `${p.firstName} ${p.lastName ?? ""}`.trim();
const fmtDue = (iso: string) => new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "short", timeZone: "Europe/Moscow" });
const KIND_LABEL: Record<string, string> = { onboarding: "внедрение", coffee_offer: "кофе", event_offer: "мероприятие", payment_reminder: "оплата" };

export default function TasksPage() {
  const { openCard, version } = useCards();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [scope, setScope] = useState<Scope | null>(null);
  const [filter, setFilter] = useState<string>("all");
  const [showDone, setShowDone] = useState(false);
  const [adding, setAdding] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const today = useMemo(() => mskDay(new Date()), []);

  useEffect(() => {
    try { const v = localStorage.getItem(FILTER_KEY); if (v) setFilter(v); } catch { /* приватный режим */ }
  }, []);
  const pickFilter = (v: string) => { setFilter(v); try { localStorage.setItem(FILTER_KEY, v); } catch { /* ок */ } };

  const load = useCallback(async () => {
    const [t, s, sc] = await Promise.all([
      fetch("/api/tasks?forWhom=manager").then(r => r.ok ? r.json() : []),
      fetch("/api/staff").then(r => r.ok ? r.json() : []),
      fetch("/api/tasks?scope=1").then(r => r.ok ? r.json() : null),
    ]);
    setTasks(t); setStaff(s); setScope(sc); setLoaded(true);
  }, []);
  useEffect(() => { load(); }, [load, version]);

  const patch = async (id: string, body: Record<string, unknown>) => {
    await fetch(`/api/tasks/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    await load();
  };
  const remove = async (t: Task) => {
    if (!confirm(`Удалить задачу «${t.title}»?`)) return;
    await fetch(`/api/tasks/${t.id}`, { method: "DELETE" });
    await load();
  };

  // Счётчики открытых задач по сотрудникам — видно, у кого завал
  const openAll = tasks.filter(t => !t.doneAt);
  const countBy = (id: string) => openAll.filter(t => id === "none" ? !t.assignee : t.assignee?.id === id).length;
  const overdueBy = (id: string) => openAll.filter(t => (id === "all" || (id === "none" ? !t.assignee : t.assignee?.id === id)) && bucketOf(t, today) === "overdue").length;

  // Ассистент видит только своё — сервер уже отфильтровал, вкладки ему не нужны
  const mineOnly = scope ? !scope.all : false;
  const visible = tasks.filter(t => {
    if (!mineOnly && filter === "none" && t.assignee) return false;
    if (!mineOnly && filter !== "all" && filter !== "none" && t.assignee?.id !== filter) return false;
    return showDone ? Boolean(t.doneAt) : !t.doneAt;
  });
  const grouped = BUCKETS.map(b => ({ ...b, items: visible.filter(t => bucketOf(t, today) === b.key) })).filter(b => b.items.length);
  const done = visible.filter(t => t.doneAt).sort((a, b) => (b.doneAt ?? "").localeCompare(a.doneAt ?? ""));

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-2">
          <h1 className="font-heading font-bold text-[22px] text-[#111] tracking-[-0.02em]">{mineOnly ? "Мои задачи" : "Задачи"}</h1>
          <PageHelp
            title="Задачи"
            description="Всё, что сотрудникам нужно сделать руками, — одним списком, по людям и срокам."
            sections={[
              { icon: "👤", title: "Чьи задачи", body: "Супер-админ видит всех: вкладки сверху — сотрудники клуба (карточки резидентов с галочкой «Сотрудник»), «Общие» — задачи без ответственного, их стоит раздать. Ассистент видит только задачи сотрудника, к которому привязан его аккаунт (раздел «Администраторы»)." },
              { icon: "📅", title: "Сроки", body: "Задачи разложены по срочности: просроченные сверху, потом сегодня, неделя, позже и без срока. Дата — по Москве." },
              { icon: "📌", title: "Откуда берутся", body: "Часть задач ставит система: шаги внедрения новичка, напоминания об оплате. Часть — вы, здесь или в карточке заявки/резидента. Клик по имени рядом с задачей открывает карточку." },
              { icon: "✈️", title: "Уведомления", body: "Когда задачу назначают или передают сотруднику, ему приходит сообщение в Telegram от клубного бота — в панель ему заходить не обязательно." },
            ]}
          />
        </div>
        {(!scope || scope.all || scope.staff) && <Button size="sm" onClick={() => setAdding(a => !a)} className="gap-1"><Plus className="h-3.5 w-3.5" />Новая задача</Button>}
      </div>

      {scope && !scope.all && !scope.staff && (
        <div className="surface px-5 py-4 text-[13px] text-[#555]">
          Ваш аккаунт не привязан к сотруднику клуба, поэтому задач не видно. Попросите супер-администратора выбрать вас в разделе «Администраторы» → «Сотрудник клуба».
        </div>
      )}

      {/* Сотрудники — только супер-админу */}
      {!mineOnly && (
        <div className="flex flex-wrap gap-1.5">
          <Tab active={filter === "all"} onClick={() => pickFilter("all")} label="Все" count={openAll.length} overdue={overdueBy("all")} />
          <Tab active={filter === "none"} onClick={() => pickFilter("none")} label="Общие" count={countBy("none")} overdue={overdueBy("none")} />
          {staff.map(s => <Tab key={s.id} active={filter === s.id} onClick={() => pickFilter(s.id)} label={s.name} count={countBy(s.id)} overdue={overdueBy(s.id)} />)}
        </div>
      )}

      {adding && <NewTask staff={staff} mineOnly={mineOnly} defaultAssignee={mineOnly ? scope?.staff?.id ?? "" : filter !== "all" && filter !== "none" ? filter : ""} onDone={async () => { setAdding(false); await load(); }} onCancel={() => setAdding(false)} />}

      {loaded && visible.length === 0 && (scope?.all || scope?.staff) && (
        <div className="surface px-5 py-8 text-center text-[13px] text-[#999]">{showDone ? "Выполненных задач нет" : "Открытых задач нет — можно выдохнуть"}</div>
      )}

      {!showDone && grouped.map(b => (
        <section key={b.key} className="surface px-5 py-4 space-y-2">
          <h2 className={cn("text-[11px] font-semibold uppercase tracking-wide", b.tone)}>{b.label} · {b.items.length}</h2>
          <ul className="divide-y divide-black/[0.05]">
            {b.items.map(t => <Row key={t.id} t={t} staff={staff} canManage={!mineOnly} overdue={b.key === "overdue"} onToggle={() => patch(t.id, { done: true })} onAssign={id => patch(t.id, { assigneeId: id })} onDue={d => patch(t.id, { dueAt: d })} onDelete={() => remove(t)} onOpen={openCard} />)}
          </ul>
        </section>
      ))}

      {showDone && done.length > 0 && (
        <section className="surface px-5 py-4 space-y-2">
          <ul className="divide-y divide-black/[0.05]">
            {done.map(t => <Row key={t.id} t={t} staff={staff} canManage={!mineOnly} overdue={false} onToggle={() => patch(t.id, { done: false })} onAssign={id => patch(t.id, { assigneeId: id })} onDue={d => patch(t.id, { dueAt: d })} onDelete={() => remove(t)} onOpen={openCard} />)}
          </ul>
        </section>
      )}

      <button type="button" onClick={() => setShowDone(s => !s)} className="text-[12px] text-[#888] hover:text-[#111] inline-flex items-center gap-1">
        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", showDone && "rotate-180")} />
        {showDone ? "К открытым задачам" : "Показать выполненные"}
      </button>
    </div>
  );
}

function Tab({ active, onClick, label, count, overdue }: { active: boolean; onClick: () => void; label: string; count: number; overdue: number }) {
  return (
    <button type="button" onClick={onClick}
      className={cn("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] transition-all border",
        active ? "bg-[#111] text-white border-[#111]" : "bg-white/70 text-[#444] border-black/[0.08] hover:border-black/20")}>
      {label}
      {count > 0 && <span className={cn("text-[10.5px] tabular-nums", active ? "text-white/70" : "text-[#999]")}>{count}</span>}
      {overdue > 0 && <span className={cn("w-1.5 h-1.5 rounded-full", active ? "bg-red-400" : "bg-red-500")} title={`просрочено: ${overdue}`} />}
    </button>
  );
}

function Row({ t, staff, canManage, overdue, onToggle, onAssign, onDue, onDelete, onOpen }: {
  t: Task; staff: Staff[]; canManage: boolean; overdue: boolean;
  onToggle: () => void; onAssign: (id: string | null) => void; onDue: (d: string | null) => void; onDelete: () => void;
  onOpen: (kind: "lead" | "user", id: string) => void;
}) {
  const [editDue, setEditDue] = useState(false);
  const who = t.user ? { kind: "user" as const, id: t.user.id, name: personName(t.user) } : t.lead ? { kind: "lead" as const, id: t.lead.id, name: personName(t.lead) } : null;
  const dueInput = t.dueAt ? new Date(t.dueAt).toISOString().slice(0, 10) : "";
  return (
    <li className="flex items-start gap-3 py-2.5 group">
      <button onClick={onToggle} title={t.doneAt ? "Вернуть в работу" : "Выполнено"}
        className={cn("mt-0.5 w-[18px] h-[18px] rounded-md border flex items-center justify-center shrink-0 transition-colors", t.doneAt ? "bg-[#111] border-[#111] text-white" : "border-black/20 bg-white hover:border-black/50")}>
        {t.doneAt && <Check className="h-3 w-3" />}
      </button>
      <div className="min-w-0 flex-1">
        <p className={cn("text-[13.5px] leading-snug", t.doneAt ? "line-through text-[#bbb]" : "text-[#111]")}>
          {t.title}
          {KIND_LABEL[t.kind] && <span className="ml-1.5 rounded-full bg-black/[0.05] px-1.5 py-px text-[10px] text-[#888] no-underline align-middle">{KIND_LABEL[t.kind]}</span>}
        </p>
        {t.message && <p className="text-[12px] text-[#777] mt-0.5 whitespace-pre-wrap">{t.message}</p>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-[11.5px] text-[#999]">
          {who && (
            <button type="button" onClick={() => onOpen(who.kind, who.id)} className="inline-flex items-center gap-1 text-[#555] hover:text-[#111] hover:underline">
              <UserRound className="h-3 w-3" />{who.name}<span className="text-[#bbb]">· {who.kind === "lead" ? "заявка" : "резидент"}</span>
            </button>
          )}
          {editDue ? (
            <input type="date" autoFocus defaultValue={dueInput} onBlur={e => { setEditDue(false); if (e.target.value !== dueInput) onDue(e.target.value || null); }}
              onKeyDown={e => { if (e.key === "Escape") setEditDue(false); }} className="h-6 rounded border border-black/10 bg-white px-1.5 text-[11.5px]" />
          ) : (
            <button type="button" onClick={() => setEditDue(true)} className={cn("inline-flex items-center gap-1 hover:text-[#111]", overdue && "text-red-600")}>
              <CalendarClock className="h-3 w-3" />{t.dueAt ? fmtDue(t.dueAt) : "без срока"}
            </button>
          )}
          {canManage && (
            <select value={t.assignee?.id ?? ""} onChange={e => onAssign(e.target.value || null)}
              className="h-6 rounded border border-transparent hover:border-black/10 bg-transparent px-1 text-[11.5px] text-[#666] cursor-pointer">
              <option value="">— общая</option>
              {staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
        </div>
      </div>
      {canManage && (
        <button onClick={onDelete} title="Удалить" className="opacity-0 group-hover:opacity-100 transition-opacity w-7 h-7 rounded-full hover:bg-black/[0.05] flex items-center justify-center text-[#bbb] hover:text-red-600 shrink-0">
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </li>
  );
}

function NewTask({ staff, mineOnly, defaultAssignee, onDone, onCancel }: { staff: Staff[]; mineOnly: boolean; defaultAssignee: string; onDone: () => Promise<void>; onCancel: () => void }) {
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [due, setDue] = useState("");
  const [assignee, setAssignee] = useState(defaultAssignee);
  const [userId, setUserId] = useState("");
  const [residents, setResidents] = useState<PickableResident[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/users").then(r => r.ok ? r.json() : []).then((rows: Array<PickableResident & { isDuplicate?: boolean; status?: string }>) =>
      setResidents(rows.filter(r => !r.isDuplicate && r.status !== "left").map(r => ({ id: r.id, firstName: r.firstName, lastName: r.lastName, username: r.username, phone: r.phone, bizField: r.bizField })))
    ).catch(() => {});
  }, []);

  const save = async () => {
    if (!title.trim()) { setError("Напишите, что сделать"); return; }
    setBusy(true); setError(null);
    const r = await fetch("/api/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, message, dueAt: due || null, assigneeId: assignee || null, userId: userId || null }) });
    setBusy(false);
    if (!r.ok) { setError((await r.json().catch(() => ({}))).error ?? "Не сохранилось"); return; }
    await onDone();
  };

  return (
    <div className="surface px-5 py-4 space-y-3">
      <Input autoFocus value={title} onChange={e => setTitle(e.target.value)} placeholder="Что сделать" className="text-[13.5px]" onKeyDown={e => e.key === "Enter" && save()} />
      <Input value={message} onChange={e => setMessage(e.target.value)} placeholder="Подробности — необязательно" className="text-[12.5px]" />
      <div className={cn("grid gap-3", mineOnly ? "sm:grid-cols-2" : "sm:grid-cols-3")}>
        {!mineOnly && (
          <label className="space-y-1">
            <span className="text-[10.5px] text-[#999]">Кому</span>
            <select value={assignee} onChange={e => setAssignee(e.target.value)} className="w-full h-9 rounded-lg border border-black/10 bg-white/80 px-2 text-[12.5px]">
              <option value="">— общая, без ответственного</option>
              {staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        )}
        <label className="space-y-1">
          <span className="text-[10.5px] text-[#999]">Срок</span>
          <input type="date" value={due} onChange={e => setDue(e.target.value)} className="w-full h-9 rounded-lg border border-black/10 bg-white/80 px-2 text-[12.5px]" />
        </label>
        <div className="space-y-1">
          <span className="text-[10.5px] text-[#999]">Про кого — необязательно</span>
          <ResidentPicker residents={residents} value={userId} onChange={id => setUserId(id)} placeholder="Резидент" />
        </div>
      </div>
      {error && <p className="text-[12px] text-red-600">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" onClick={onCancel}>Отмена</Button>
        <Button size="sm" disabled={busy} onClick={save}>{busy ? "Сохраняем…" : assignee && !mineOnly ? "Создать и уведомить" : "Создать"}</Button>
      </div>
    </div>
  );
}
