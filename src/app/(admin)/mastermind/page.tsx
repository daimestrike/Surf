"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowRight, CalendarDays, CircleHelp, Edit2, MapPin, Plus, Receipt, RotateCcw, UsersRound, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Modal } from "@/components/ui/modal";
import { CardLink } from "@/components/admin/pipeline/card-provider";
import { formatMsk, toMskInputValue } from "@/lib/msk";
import { mastermindMoney as rub, mastermindStats, type MastermindData, type MastermindGroupView,
  type MastermindMeetingView, type MastermindRegistrationView } from "@/lib/mastermind-view";

type Action = (url: string, method: string, body: unknown) => Promise<void>;
const selectClass = "w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-[13px]";
const boxClass = "rounded-2xl border border-black/[0.07] bg-white/80";
const personName = (user: { firstName: string; lastName: string | null }) => [user.firstName, user.lastName].filter(Boolean).join(" ");
const today = () => toMskInputValue(new Date()).slice(0, 10);
const errorText = (error: unknown) => error instanceof Error ? error.message : "Не удалось сохранить данные";

async function readResponse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Ошибка загрузки данных");
  return data as T;
}
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block space-y-1.5"><span className="text-[12px] font-medium text-[#555]">{label}</span>{children}</label>;
}
function ErrorMessage({ message }: { message: string }) {
  return message ? <p role="alert" className="rounded-xl bg-red-50 p-3 text-[13px] text-red-700">{message}</p> : null;
}

function MeetingForm({ groups, meeting, next, action, onClose }: {
  groups: MastermindGroupView[]; meeting?: MastermindMeetingView; next?: boolean; action: Action; onClose: () => void;
}) {
  const [form, setForm] = useState({ groupId: meeting?.group.id || groups.find(g => g.isActive && g.kind === "mastermind")?.id || groups.find(g => g.isActive)?.id || "",
    title: meeting?.title || "", description: meeting?.description || "", date: meeting && !next ? toMskInputValue(meeting.date) : "",
    location: meeting?.location || "", price: meeting ? String(meeting.priceMinor / 100) : "" });
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const group = groups.find(g => g.id === form.groupId);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const { groupId, ...fields } = form;
      await action(meeting && !next ? `/api/mastermind/${meeting.id}` : "/api/mastermind", meeting && !next ? "PATCH" : "POST",
        meeting && !next ? fields : { ...fields, groupId, ...(next && meeting ? { previousId: meeting.id } : {}) });
      onClose();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  return <form onSubmit={submit} className="space-y-4">
    <Field label="Группа"><select aria-label="Группа мастермайнда" className={selectClass} value={form.groupId} disabled={!!meeting} required
      onChange={e => setForm({ ...form, groupId: e.target.value })}>
      <option value="">Выберите группу</option>{groups.filter(g => g.isActive || g.id === form.groupId).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
    </select></Field>
    {group && <p className="text-[12px] text-[#777]">{meeting && !next ? "Состав участников сохраняется в этой встрече." : `${new Set(group.memberships.map(m => m.user.id)).size} участников группы будут добавлены во встречу.`}</p>}
    {!groups.some(g => g.isActive) && <p className="text-[13px]">Сначала создайте действующую группу в разделе <Link className="underline" href="/club-groups">«Группы»</Link>.</p>}
    <Field label="Название встречи"><Input aria-label="Название встречи" required maxLength={200} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="Разбор целей и бизнес-запросов" /></Field>
    <Field label="Дата и время, МСК"><Input aria-label="Дата и время встречи" type="datetime-local" required value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} /></Field>
    <Field label="Место или ссылка на встречу"><Input value={form.location} onChange={e => setForm({ ...form, location: e.target.value })} /></Field>
    <Field label="Стоимость участия, ₽"><Input aria-label="Стоимость участия" inputMode="decimal" required value={form.price} onChange={e => setForm({ ...form, price: e.target.value })} placeholder="0 — стоимость ещё не определена" /></Field>
    {meeting && !next && <p className="text-[12px] text-[#777]">Изменение стоимости действует для новых счетов. Выставленные счета сохраняют свою сумму.</p>}
    <Field label="Описание и программа"><Textarea rows={4} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} /></Field>
    <ErrorMessage message={error} />
    <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Отмена</Button><Button disabled={busy || !form.groupId}>{busy ? "Сохраняем…" : next ? "Создать следующую встречу" : meeting ? "Сохранить" : "Создать встречу"}</Button></div>
  </form>;
}

function BillingForm({ meeting, registration, refund, action, onClose }: {
  meeting: MastermindMeetingView; registration: MastermindRegistrationView; refund?: boolean; action: Action; onClose: () => void;
}) {
  const invoice = registration.invoice;
  const [amount, setAmount] = useState(String((invoice ? refund ? invoice.paidMinor : invoice.amountMinor - invoice.paidMinor : meeting.priceMinor) / 100));
  const [date, setDate] = useState(today()), [method, setMethod] = useState("transfer"), [note, setNote] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [requestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      await action(invoice ? `/api/mastermind/invoices/${invoice.id}/payments` : `/api/mastermind/${meeting.id}/participants/${registration.id}/invoice`, "POST",
        invoice ? { requestId, amount, kind: refund ? "refund" : "payment", date, method, note } : { amount, ...(dueDate ? { dueDate } : {}) });
      onClose();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  return <form onSubmit={submit} className="space-y-4">
    <div><p className="font-semibold break-words">{personName(registration.user)}</p><p className="text-[12px] text-[#777]">{invoice?.number || meeting.title}</p></div>
    <Field label={refund ? "Сумма возврата, ₽" : invoice ? "Полученная сумма, ₽" : "Сумма счета, ₽"}><Input aria-label="Сумма" inputMode="decimal" required value={amount} onChange={e => setAmount(e.target.value)} /></Field>
    {invoice ? <>
      <Field label={refund ? "Дата возврата" : "Дата оплаты"}><Input aria-label="Дата оплаты" type="date" max={today()} required value={date} onChange={e => setDate(e.target.value)} /></Field>
      <Field label="Способ"><select className={selectClass} value={method} onChange={e => setMethod(e.target.value)}><option value="transfer">Перевод</option><option value="cash">Наличные</option><option value="card">Карта</option></select></Field>
      <Field label="Комментарий"><Textarea value={note} onChange={e => setNote(e.target.value)} placeholder="Номер платежа или пояснение" /></Field>
      <p className="text-[12px] text-[#777]">Запись сохранится в истории оплат этого счета.</p>
    </> : <Field label="Срок оплаты, необязательно"><Input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} /></Field>}
    <ErrorMessage message={error} />
    <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Отмена</Button><Button disabled={busy}>{busy ? "Сохраняем…" : refund ? "Записать возврат" : invoice ? "Записать оплату" : "Выставить счет"}</Button></div>
  </form>;
}

function Statistics({ meetings }: { meetings: MastermindMeetingView[] }) {
  const [from, setFrom] = useState(""), [until, setUntil] = useState("");
  const invalidPeriod = !!(from && until && from > until);
  const filtered = invalidPeriod ? [] : meetings.filter(m => {
    const day = toMskInputValue(m.date).slice(0, 10);
    return (!from || day >= from) && (!until || day <= until);
  });
  const stats = mastermindStats(filtered);
  const byGroup = [...new Map(filtered.map(m => [m.group.id, m.group])).values()].map(group => ({ group, stats: mastermindStats(filtered.filter(m => m.group.id === group.id)) }));
  const attendance = stats.attended + stats.absent;
  return <div className="space-y-5">
    <div className="flex flex-wrap items-end gap-3"><Field label="Встречи с"><Input aria-label="Аналитика с" type="date" value={from} onChange={e => setFrom(e.target.value)} /></Field><Field label="По"><Input aria-label="Аналитика по" type="date" value={until} onChange={e => setUntil(e.target.value)} /></Field><Button variant="ghost" onClick={() => { setFrom(""); setUntil(""); }}>Все даты</Button></div>
    <ErrorMessage message={invalidPeriod ? "Начало периода должно быть раньше его окончания" : ""} />
    <p className="text-[12px] text-[#777]">Период — по дате встречи, МСК. Оплаты показаны за вычетом возвратов по счетам выбранных встреч. Архивные встречи включены.</p>
    <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
      {[{ label: "Встречи / резиденты", value: `${stats.meetings} / ${stats.uniqueResidents}`, detail: `${stats.participants} участий` },
        { label: "Получено", value: rub(stats.paidMinor), detail: `Выставлено ${rub(stats.invoicedMinor)}` },
        { label: "Остаток по счетам", value: rub(stats.debtMinor), detail: `${stats.withoutInvoice} участников без счета` },
        { label: "Посещаемость", value: attendance ? `${Math.round(stats.attended / attendance * 100)}%` : "—", detail: `Пришли ${stats.attended} · не пришли ${stats.absent} · без отметки ${stats.unmarked}` },
      ].map(item => <div key={item.label} className={`${boxClass} p-4`}><p className="text-[12px] text-[#777]">{item.label}</p><p className="text-[23px] font-semibold mt-1">{item.value}</p><p className="text-[11px] text-[#777] mt-1">{item.detail}</p></div>)}
    </div>
    <div className={`${boxClass} overflow-x-auto`}><table className="w-full text-[13px] text-left"><thead className="bg-black/[0.025] text-[#777]"><tr>{["Группа", "Встречи", "Участия", "Выставлено", "Получено", "Остаток", "Пришли"].map(label => <th key={label} className="p-3 font-medium whitespace-nowrap">{label}</th>)}</tr></thead><tbody>
      {byGroup.map(({ group, stats: s }) => <tr key={group.id} className="border-t border-black/[0.05]"><td className="p-3 min-w-48 font-medium break-words">{group.name}</td><td className="p-3">{s.meetings}</td><td className="p-3">{s.participants}</td><td className="p-3 whitespace-nowrap">{rub(s.invoicedMinor)}</td><td className="p-3 whitespace-nowrap">{rub(s.paidMinor)}</td><td className="p-3 whitespace-nowrap">{rub(s.debtMinor)}</td><td className="p-3">{s.attended}</td></tr>)}
      {!byGroup.length && <tr><td colSpan={7} className="p-8 text-center text-[#777]">В этом периоде нет встреч</td></tr>}
    </tbody></table></div>
  </div>;
}

export default function MastermindPage() {
  const [data, setData] = useState<MastermindData | null>(null), [error, setError] = useState("");
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true);
  const [view, setView] = useState<"meetings" | "analytics">("meetings");
  const [scope, setScope] = useState("upcoming"), [groupId, setGroupId] = useState(""), [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<{ meeting?: MastermindMeetingView; next?: boolean } | null>(null);
  const [billing, setBilling] = useState<{ registration: MastermindRegistrationView; refund?: boolean } | null>(null);
  const [addUser, setAddUser] = useState("");
  const load = useCallback(() => fetch("/api/mastermind", { cache: "no-store" }).then(readResponse<MastermindData>).then(result => {
    setData(result);
    setSelectedId(current => current && result.meetings.some(m => m.id === current) ? current :
      result.meetings.find(m => m.isActive && new Date(m.date) >= new Date())?.id || result.meetings.at(-1)?.id || null);
  }), []);
  useEffect(() => { load().catch(e => setError(errorText(e))).finally(() => setLoading(false)); }, [load]);
  const action: Action = async (url, method, body) => {
    setBusy(true); setError("");
    try {
      await readResponse(await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
      await load();
    } finally { setBusy(false); }
  };
  const run = (url: string, method: string, body: unknown) => action(url, method, body).catch(e => setError(errorText(e)));
  const meeting = data?.meetings.find(m => m.id === selectedId);
  const registrations = meeting?.registrations || [];
  const groupMembers = data?.groups.find(g => g.id === meeting?.group.id)?.memberships || [];
  const additions = [...new Map(groupMembers.map(m => [m.user.id, m.user])).values()].filter(u => !registrations.some(r => r.userId === u.id && !r.cancelled));
  const groupMeetings = (data?.meetings || []).filter(m => !groupId || m.group.id === groupId);
  const listed = groupMeetings.filter(m => {
    const upcoming = new Date(m.date) >= new Date();
    return (scope === "archive" ? !m.isActive : m.isActive && (scope === "upcoming" ? upcoming : !upcoming)) &&
      `${m.title} ${m.group.name} ${m.location}`.toLowerCase().includes(search.toLowerCase());
  }).sort((a, b) => scope === "upcoming" ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date));
  const stats = meeting ? mastermindStats([meeting]) : null;
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="font-heading text-[25px] font-bold tracking-tight">Мастермайнд</h1><p className="mt-1 text-[13px] text-[#777]">Платные встречи групп · ручной учёт счетов и оплат</p></div><Button onClick={() => setForm({})} disabled={!data}><Plus className="h-4 w-4" />Создать встречу</Button></div>
    <div className="flex flex-wrap items-center gap-3"><div className="inline-flex rounded-xl bg-black/[0.04] p-1 gap-1">{[{ id: "meetings", title: "Встречи" }, { id: "analytics", title: "Аналитика" }].map(item => <button key={item.id} className={`rounded-lg px-4 py-2 text-[13px] font-medium ${view === item.id ? "bg-white shadow-sm text-[#111]" : "text-[#777]"}`} onClick={() => setView(item.id as typeof view)}>{item.title}</button>)}</div>
      <select aria-label="Фильтр по группе" className={`${selectClass} sm:max-w-80`} value={groupId} onChange={e => setGroupId(e.target.value)}><option value="">Все группы</option>{data?.groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
    </div>
    <ErrorMessage message={error} />
    {loading ? <p className="p-10 text-center text-[#777]">Загружаем мастермайнды…</p> : !data ? <Button onClick={() => load().catch(e => setError(errorText(e)))}>Повторить загрузку</Button> : view === "analytics" ? <Statistics meetings={groupMeetings} /> : <>
      <div className="flex flex-wrap gap-3 items-center"><div className="flex gap-1">{[{ id: "upcoming", title: "Предстоящие" }, { id: "past", title: "Прошедшие" }, { id: "archive", title: "Архив" }].map(item => <Button key={item.id} size="sm" variant={scope === item.id ? "default" : "ghost"} onClick={() => setScope(item.id)}>{item.title}</Button>)}</div><Input aria-label="Поиск встреч" className="sm:max-w-72" value={search} onChange={e => setSearch(e.target.value)} placeholder="Поиск по названию, группе, месту" /></div>
      <div className="grid xl:grid-cols-[minmax(260px,0.8fr)_minmax(0,1.8fr)] gap-5 items-start">
        <div className="space-y-3 min-w-0">{listed.map(m => {
          const s = mastermindStats([m]);
          return <button key={m.id} onClick={() => { setSelectedId(m.id); setAddUser(""); }} className={`${boxClass} w-full text-left p-4 transition-colors ${m.id === selectedId ? "ring-2 ring-[#111]/70" : "hover:bg-white"}`}>
            <p className="text-[11px] uppercase tracking-wide text-[#777] break-words">{m.group.name}</p><p className="mt-1 text-[16px] font-semibold break-words">{m.title}</p>
            <p className="mt-2 text-[12px] text-[#555] flex gap-2 items-center"><CalendarDays className="h-3.5 w-3.5 shrink-0" />{formatMsk(m.date)} МСК</p>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12px]"><span>{s.participants} участников</span><span>{m.priceMinor ? rub(m.priceMinor) : "Стоимость не задана"}</span></div>
            <p className="mt-1 text-[11px] text-[#777]">Получено {rub(s.paidMinor)} · остаток {rub(s.debtMinor)}</p>
          </button>;
        })}{!listed.length && <div className={`${boxClass} p-6 text-center`}><UsersRound className="mx-auto h-7 w-7 text-[#aaa]" /><p className="mt-3 text-[14px] font-medium">Встреч пока нет</p><p className="mt-1 text-[12px] text-[#777]">Создайте встречу для группы или измените фильтр.</p></div>}</div>
        {meeting && stats ? <div className={`${boxClass} min-w-0 overflow-hidden`}>
          <div className="p-5 border-b border-black/[0.06] space-y-3"><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><p className="text-[12px] text-[#777] break-words">{meeting.group.name}{!meeting.isActive ? " · архив" : ""}</p><h2 className="text-[21px] font-semibold break-words mt-1">{meeting.title}</h2></div><Button size="sm" variant="ghost" onClick={() => setForm({ meeting })}><Edit2 className="h-3.5 w-3.5" />Изменить встречу</Button></div>
            <div className="flex flex-wrap gap-3 text-[12px] text-[#555]"><span className="flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5" />{formatMsk(meeting.date)} МСК</span>{meeting.location && <span className="flex items-center gap-1.5 break-words"><MapPin className="h-3.5 w-3.5 shrink-0" />{meeting.location}</span>}<span>{meeting.priceMinor ? `${rub(meeting.priceMinor)} / участник` : "Стоимость не задана"}</span></div>
            {meeting.description && <p className="text-[13px] text-[#555] whitespace-pre-wrap break-words">{meeting.description}</p>}
            <div className="flex flex-wrap gap-x-5 gap-y-2 py-2 text-[13px]"><span>Участников <b>{stats.participants}</b></span><span className="text-emerald-700">Получено <b>{rub(stats.paidMinor)}</b></span><span>Остаток <b>{rub(stats.debtMinor)}</b></span></div>
            <div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" onClick={() => setForm({ meeting, next: true })} disabled={!meeting.group.isActive}><ArrowRight className="h-3.5 w-3.5" />Следующая встреча</Button><Button variant="ghost" size="sm" disabled={busy} onClick={() => run(`/api/mastermind/${meeting.id}`, "PATCH", { isActive: !meeting.isActive })}>{meeting.isActive ? "В архив" : "Вернуть из архива"}</Button></div>
          </div>
          <div className="p-5 space-y-4"><div className="flex items-center justify-between gap-2"><h3 className="font-semibold text-[14px]">Участники и оплата</h3><span className="text-[11px] text-[#777]">{stats.withoutInvoice} без счета</span></div>
            {meeting.isActive && additions.length > 0 && <form className="flex flex-wrap sm:flex-nowrap gap-2" onSubmit={async e => {
              e.preventDefault(); if (!addUser) return;
              try { await action(`/api/mastermind/${meeting.id}/participants`, "POST", { userId: addUser }); setAddUser(""); } catch (e) { setError(errorText(e)); }
            }}><select aria-label="Добавить участника группы" className={selectClass} required value={addUser} onChange={e => setAddUser(e.target.value)}><option value="">Добавить из состава группы</option>{additions.map(u => <option key={u.id} value={u.id}>{personName(u)}</option>)}</select><Button size="sm" disabled={busy || !addUser}>Добавить</Button></form>}
            {!registrations.length && <p className="text-[13px] text-[#777]">В группе пока нет действующих резидентов. Добавьте их в разделе <Link className="underline" href="/club-groups">«Группы»</Link>, затем выберите здесь.</p>}
            {registrations.map(r => <div key={r.id} className={`rounded-xl border border-black/[0.07] p-4 space-y-3 ${r.cancelled ? "bg-black/[0.025]" : "bg-white"}`}>
              <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-3"><div className="min-w-0 flex-1"><CardLink kind="user" id={r.userId} title="Открыть карточку" className="text-left text-[15px] leading-snug font-semibold break-words hover:underline">{personName(r.user)}</CardLink>{r.user.bizField && <p className="text-[12px] text-[#777] mt-1 break-words">{r.user.bizField}</p>}<p className="text-[11px] text-[#777] mt-1 break-words">{[r.user.phone, r.user.username ? `@${r.user.username}` : ""].filter(Boolean).join(" · ")}</p></div>
                <span className={`rounded-full px-2.5 py-1 text-[11px] shrink-0 ${r.cancelled ? "bg-black/5 text-[#777]" : !r.invoice ? "bg-black/5 text-[#777]" : r.invoice.paidMinor >= r.invoice.amountMinor ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{r.cancelled ? "Участие отменено" : !r.invoice ? "Без счета" : r.invoice.paidMinor >= r.invoice.amountMinor ? "Оплачено" : r.invoice.paidMinor ? "Частичная оплата" : "Ожидает оплаты"}</span>
              </div>
              {r.invoice && <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]"><span>{r.invoice.number} · {rub(r.invoice.amountMinor)}</span><span className="text-[#777]">Оплачено {rub(r.invoice.paidMinor)}{r.invoice.paidMinor < r.invoice.amountMinor && !r.cancelled ? ` · остаток ${rub(r.invoice.amountMinor - r.invoice.paidMinor)}` : ""}</span>{r.invoice.dueAt && <span className="text-[#777]">Оплатить до {formatMsk(r.invoice.dueAt, { hour: undefined, minute: undefined })}</span>}</div>}
              <div className="flex flex-wrap items-center gap-2">
                {!r.cancelled && <select aria-label={`Посещение: ${personName(r.user)}`} className={`${selectClass} sm:max-w-44`} disabled={busy} value={r.attended === null ? "" : r.attended ? "yes" : "no"} onChange={e => run(`/api/mastermind/${meeting.id}/participants/${r.id}`, "PATCH", { attended: e.target.value === "" ? null : e.target.value === "yes" })}><option value="">Посещение не отмечено</option><option value="yes">Пришёл</option><option value="no">Не пришёл</option></select>}
                {data.canManagePayments && !r.cancelled && (!r.invoice ? meeting.isActive && <Button size="sm" variant="outline" onClick={() => setBilling({ registration: r })}><Receipt className="h-3.5 w-3.5" />Выставить счет</Button> : <>
                  {r.invoice.paidMinor < r.invoice.amountMinor && <Button size="sm" variant="outline" onClick={() => setBilling({ registration: r })}><Wallet className="h-3.5 w-3.5" />Записать оплату</Button>}
                  {r.invoice.paidMinor > 0 && <Button size="sm" variant="ghost" onClick={() => setBilling({ registration: r, refund: true })}><RotateCcw className="h-3.5 w-3.5" />Возврат</Button>}
                </>)}
                {r.invoice && <a href={`/api/mastermind/invoices/${r.invoice.id}/print`} target="_blank" rel="noopener noreferrer" className="text-[12px] underline underline-offset-2 px-2">Печать счета</a>}
                {(!r.cancelled || (meeting.isActive && groupMembers.some(m => m.user.id === r.userId))) && <Button size="sm" variant="ghost" disabled={busy || (!r.cancelled && (r.invoice?.paidMinor || 0) > 0)} title={!r.cancelled && (r.invoice?.paidMinor || 0) > 0 ? "Сначала оформите возврат оплаты" : undefined} onClick={() => run(`/api/mastermind/${meeting.id}/participants/${r.id}`, "PATCH", { cancelled: !r.cancelled })}>{r.cancelled ? "Вернуть участника" : "Отменить участие"}</Button>}
              </div>
              {r.invoice && r.invoice.payments.length > 0 && <details className="text-[12px]"><summary className="cursor-pointer text-[#777]">История оплат · {r.invoice.payments.length}</summary><div className="mt-2 space-y-2">{r.invoice.payments.map(p => <div key={p.id} className="border-t border-black/[0.05] pt-2"><div className="flex flex-wrap gap-x-3"><span className={p.amountMinor < 0 ? "text-red-700" : "text-emerald-700"}>{p.amountMinor < 0 ? "Возврат" : "Оплата"} {rub(Math.abs(p.amountMinor))}</span><span>{formatMsk(p.paidAt, { hour: undefined, minute: undefined })}</span><span className="text-[#777]">{{ transfer: "Перевод", cash: "Наличные", card: "Карта" }[p.method] || p.method}</span></div>{p.note && <p className="mt-1 whitespace-pre-wrap break-words">{p.note}</p>}<p className="text-[10px] text-[#999] mt-1">{p.adminName}</p></div>)}</div></details>}
            </div>)}
            {!data.canManagePayments && <p className="text-[12px] text-[#777]">Счета, оплаты и возвраты записывает супер-администратор.</p>}
          </div>
        </div> : <div className={`${boxClass} p-10 text-center text-[#777] text-[13px]`}>Выберите встречу, чтобы увидеть участников, счета и посещаемость.</div>}
      </div>
      <details className="text-[12px] text-[#777]"><summary className="cursor-pointer inline-flex items-center gap-1.5"><CircleHelp className="h-3.5 w-3.5" />Как работает раздел</summary><p className="mt-2 max-w-3xl">Каждая встреча принадлежит одной группе. Её участники добавляются из текущего состава группы; история предыдущих встреч сохраняется. Выставьте участникам счета и отмечайте фактически полученные суммы. «Следующая встреча» создаёт новое мероприятие с текущим составом группы и отдельными счетами. Посещение отмечается независимо от оплаты.</p></details>
    </>}
    {data && form && <Modal open onClose={() => setForm(null)} title={form.next ? "Следующая встреча группы" : form.meeting ? "Изменить мастермайнд" : "Создать мастермайнд"}><MeetingForm groups={data.groups} meeting={form.meeting} next={form.next} action={action} onClose={() => setForm(null)} /></Modal>}
    {meeting && billing && <Modal open onClose={() => setBilling(null)} title={billing.refund ? "Оформить возврат" : billing.registration.invoice ? "Записать оплату" : "Выставить счет"}><BillingForm meeting={meeting} registration={billing.registration} refund={billing.refund} action={action} onClose={() => setBilling(null)} /></Modal>}
  </div>;
}
