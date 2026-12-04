"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Archive, ArrowRight, CalendarDays, Check, Edit2, History, MapPin, MoreHorizontal, Plus, Printer, Receipt, RotateCcw, Trash2, Undo2, UserPlus, UserX, UsersRound, Wallet, X } from "lucide-react";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { PageHelp } from "@/components/ui/page-help";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Modal } from "@/components/ui/modal";
import { CardLink } from "@/components/admin/pipeline/card-provider";
import { formatMsk, parseMskInput as parseMsk, toMskInputValue } from "@/lib/msk";
import { mastermindMoney as rub, mastermindStats, formatPeriod, meetingEnd, isOngoing, type MastermindData, type MastermindGroupView,
  type MastermindMeetingView, type MastermindRegistrationView, type MastermindResidentView } from "@/lib/mastermind-view";
import { ask } from "@/components/ui/feedback";
import { PageIcon } from "@/components/admin/page-icon";
import { ResidentPicker, type PickableResident } from "@/components/admin/resident-picker";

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
  return <label className="block space-y-1.5"><span className="text-[12px] font-medium text-[#3f3f44]">{label}</span>{children}</label>;
}
function ErrorMessage({ message }: { message: string }) {
  return message ? <p role="alert" className="rounded-xl bg-red-50 p-3 text-[13px] text-red-700">{message}</p> : null;
}

function MeetingForm({ groups, meeting, next, action, onClose }: {
  groups: MastermindGroupView[]; meeting?: MastermindMeetingView; next?: boolean; action: Action; onClose: () => void;
}) {
  const [form, setForm] = useState({ groupId: meeting?.group.id || groups.find(g => g.isActive && g.kind === "mastermind")?.id || groups.find(g => g.isActive)?.id || "",
    title: meeting?.title || "", description: meeting?.description || "", date: meeting && !next ? toMskInputValue(meeting.date) : "",
    endDate: meeting?.endDate && !next ? toMskInputValue(meeting.endDate) : "",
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
    {group && <p className="text-[12px] text-[#545458]">{meeting && !next ? "Состав участников сохраняется в этой встрече." : `${new Set(group.memberships.map(m => m.user.id)).size} участников группы будут добавлены во встречу.`}</p>}
    {!groups.some(g => g.isActive) && <p className="text-[13px]">Сначала создайте действующую группу в разделе <Link className="underline" href="/club-groups">«Группы»</Link>.</p>}
    <Field label="Название встречи"><Input aria-label="Название встречи" required maxLength={200} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="Разбор целей и бизнес-запросов" /></Field>
    {/* Начало и конец: выезд или интенсив идёт с 01.10 06:00 до 03.10 18:00.
        Конец необязателен — у обычной вечерней встречи его можно не указывать */}
    <div className="grid sm:grid-cols-2 gap-3">
      <Field label="Начало, МСК"><Input aria-label="Начало встречи" type="datetime-local" required value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} /></Field>
      <Field label="Окончание, МСК"><Input aria-label="Окончание встречи" type="datetime-local" min={form.date || undefined} value={form.endDate} onChange={e => setForm({ ...form, endDate: e.target.value })} /></Field>
    </div>
    {form.date && form.endDate && form.endDate <= form.date && <p className="text-[12px] text-red-600">Окончание должно быть позже начала</p>}
    {form.date && form.endDate > form.date && <p className="text-[12px] text-[#545458]">Встреча идёт: {formatPeriod(parseMsk(form.date), parseMsk(form.endDate))}</p>}
    <Field label="Место или ссылка на встречу"><Input value={form.location} onChange={e => setForm({ ...form, location: e.target.value })} /></Field>
    <Field label="Стоимость участия, ₽"><Input aria-label="Стоимость участия" inputMode="decimal" required value={form.price} onChange={e => setForm({ ...form, price: e.target.value })} placeholder="0 — стоимость ещё не определена" /></Field>
    {meeting && !next && <p className="text-[12px] text-[#545458]">Изменение стоимости действует для новых счетов. Выставленные счета сохраняют свою сумму.</p>}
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
    <div><p className="font-semibold break-words">{personName(registration.user)}</p><p className="text-[12px] text-[#545458]">{invoice?.number || meeting.title}</p></div>
    <Field label={refund ? "Сумма возврата, ₽" : invoice ? "Полученная сумма, ₽" : "Сумма счета, ₽"}><Input aria-label="Сумма" inputMode="decimal" required value={amount} onChange={e => setAmount(e.target.value)} /></Field>
    {invoice ? <>
      <Field label={refund ? "Дата возврата" : "Дата оплаты"}><Input aria-label="Дата оплаты" type="date" max={today()} required value={date} onChange={e => setDate(e.target.value)} /></Field>
      <Field label="Способ"><select className={selectClass} value={method} onChange={e => setMethod(e.target.value)}><option value="transfer">Перевод</option><option value="cash">Наличные</option><option value="card">Карта</option></select></Field>
      <Field label="Комментарий"><Textarea value={note} onChange={e => setNote(e.target.value)} placeholder="Номер платежа или пояснение" /></Field>
      <p className="text-[12px] text-[#545458]">Запись сохранится в истории оплат этого счета.</p>
    </> : <Field label="Срок оплаты, необязательно"><Input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} /></Field>}
    <ErrorMessage message={error} />
    <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Отмена</Button><Button disabled={busy}>{busy ? "Сохраняем…" : refund ? "Записать возврат" : invoice ? "Записать оплату" : "Выставить счет"}</Button></div>
  </form>;
}

/**
 * Добавить на встречу: резидента или человека не из клуба.
 *
 * Резидент из состава группы становится обычным участником, из другой группы —
 * гостем этой встречи: счёт, оплата и посещение у него такие же, но в
 * следующую встречу группы он не переносится. Человека не из клуба записываем
 * без резидентской карточки — как гостя мероприятия
 */
function AddPeopleForm({ meeting, residents, memberIds, action, onClose }: {
  meeting: MastermindMeetingView; residents: MastermindResidentView[]; memberIds: Set<string>; action: Action; onClose: () => void;
}) {
  const [mode, setMode] = useState<"resident" | "outsider">("resident");
  const [picked, setPicked] = useState("");
  const [guest, setGuest] = useState({ firstName: "", lastName: "", phone: "", note: "" });
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const taken = new Set(meeting.registrations.filter(r => !r.cancelled).map(r => r.userId));
  const list: PickableResident[] = residents.filter(r => !taken.has(r.id))
    .map(r => ({ ...r, hint: memberIds.has(r.id) ? "из группы" : "гость" }));
  const pickedIsGuest = !!picked && !memberIds.has(picked);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      if (mode === "resident") await action(`/api/mastermind/${meeting.id}/participants`, "POST", { userId: picked });
      else await action(`/api/mastermind/${meeting.id}/guests`, "POST", guest);
      onClose();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  return <form onSubmit={submit} className="space-y-4">
    <div className="flex gap-1 rounded-xl bg-black/[0.04] p-1" role="tablist">
      {([["resident", "Резидент клуба"], ["outsider", "Не из клуба"]] as const).map(([key, label]) =>
        <button key={key} type="button" role="tab" aria-selected={mode === key} onClick={() => { setMode(key); setError(""); }}
          className={`flex-1 rounded-lg px-3 py-1.5 text-[13px] transition-colors ${mode === key ? "bg-white font-medium text-[#111] shadow-sm" : "text-[#545458] hover:text-[#111]"}`}>{label}</button>)}
    </div>
    {mode === "resident" ? <>
      <Field label="Кого добавить"><ResidentPicker residents={list} value={picked} onChange={id => setPicked(id)} autoFocus /></Field>
      <p className="text-[12px] text-[#545458]">
        {pickedIsGuest
          ? "Не из этой группы — будет гостем встречи: счёт, оплата и посещение как у участников, в следующую встречу группы не переносится."
          : "Участник группы — обычной записью. Резидент из другой группы — гостем этой встречи."}
      </p>
    </> : <>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Имя"><Input aria-label="Имя гостя" required maxLength={100} autoFocus value={guest.firstName} onChange={e => setGuest({ ...guest, firstName: e.target.value })} /></Field>
        <Field label="Фамилия"><Input aria-label="Фамилия гостя" maxLength={100} value={guest.lastName} onChange={e => setGuest({ ...guest, lastName: e.target.value })} /></Field>
      </div>
      <Field label="Телефон"><Input aria-label="Телефон гостя" type="tel" maxLength={40} value={guest.phone} onChange={e => setGuest({ ...guest, phone: e.target.value })} placeholder="+7…" /></Field>
      <Field label="Кто пригласил, заметка"><Textarea rows={2} maxLength={2000} value={guest.note} onChange={e => setGuest({ ...guest, note: e.target.value })} placeholder="Например: партнёр Анны, думает о вступлении" /></Field>
      <p className="text-[12px] text-[#545458]">Карточку резидента не заводим: гость не попадёт в рассылки и подбор пар. Если телефон уже есть у резидента — пригласите его во вкладке «Резидент клуба».</p>
    </>}
    <ErrorMessage message={error} />
    <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Отмена</Button>
      <Button disabled={busy || (mode === "resident" ? !picked : !guest.firstName.trim())}>{busy ? "Сохраняем…" : mode === "outsider" || pickedIsGuest ? "Добавить гостя" : "Добавить участника"}</Button></div>
  </form>;
}

/** «Пришёл / не пришёл» — два нажатия; повторное снимает отметку */
function AttendanceToggle({ value, name, busy, onChange }: { value: boolean | null; name: string; busy: boolean; onChange: (v: boolean | null) => void }) {
  return <div className="flex shrink-0 rounded-lg border border-black/10 overflow-hidden" role="group" aria-label={`Посещение: ${name}`}>
    {([[true, "Пришёл", Check], [false, "Не пришёл", X]] as const).map(([val, label, Icon]) => {
      const on = value === val;
      return <button key={label} disabled={busy} title={on ? "Снять отметку" : label} onClick={() => onChange(on ? null : val)}
        className={`h-7 px-2 flex items-center gap-1 text-[12px] transition-colors ${on ? (val ? "bg-emerald-600 text-white" : "bg-red-500 text-white") : "bg-white text-[#545458] hover:bg-black/[0.04]"}`}>
        <Icon className="h-3 w-3" /><span className="hidden md:inline">{label}</span>
      </button>;
    })}
  </div>;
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
    <p className="text-[12px] text-[#545458]">Период — по дате встречи, МСК. Оплаты показаны за вычетом возвратов по счетам выбранных встреч. Архивные встречи включены.</p>
    <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
      {[{ label: "Встречи / резиденты", value: `${stats.meetings} / ${stats.uniqueResidents}`, detail: `${stats.participants} участий` },
        { label: "Получено", value: rub(stats.paidMinor), detail: `Выставлено ${rub(stats.invoicedMinor)}` },
        { label: "Остаток по счетам", value: rub(stats.debtMinor), detail: `${stats.withoutInvoice} участников без счета` },
        { label: "Посещаемость", value: attendance ? `${Math.round(stats.attended / attendance * 100)}%` : "—", detail: `Пришли ${stats.attended} · не пришли ${stats.absent} · без отметки ${stats.unmarked}` },
      ].map(item => <div key={item.label} className={`${boxClass} p-4`}><p className="text-[12px] text-[#545458]">{item.label}</p><p className="text-[22px] font-semibold mt-1">{item.value}</p><p className="text-[11px] text-[#545458] mt-1">{item.detail}</p></div>)}
    </div>
    <div className={`${boxClass} overflow-x-auto`}><table className="w-full text-[13px] text-left"><thead className="bg-black/[0.025] text-[#545458]"><tr>{["Группа", "Встречи", "Участия", "Выставлено", "Получено", "Остаток", "Пришли"].map(label => <th key={label} className="p-3 font-medium whitespace-nowrap">{label}</th>)}</tr></thead><tbody>
      {byGroup.map(({ group, stats: s }) => <tr key={group.id} className="border-t border-black/[0.05]"><td className="p-3 min-w-48 font-medium break-words">{group.name}</td><td className="p-3">{s.meetings}</td><td className="p-3">{s.participants}</td><td className="p-3 whitespace-nowrap">{rub(s.invoicedMinor)}</td><td className="p-3 whitespace-nowrap">{rub(s.paidMinor)}</td><td className="p-3 whitespace-nowrap">{rub(s.debtMinor)}</td><td className="p-3">{s.attended}</td></tr>)}
      {!byGroup.length && <tr><td colSpan={7} className="p-8 text-center text-[#545458]">В этом периоде нет встреч</td></tr>}
    </tbody></table></div>
  </div>;
}

/** Статус оплаты участника — одной плашкой */
function payState(r: MastermindRegistrationView): { text: string; tone: string } {
  if (r.cancelled) return { text: "Участие отменено", tone: "bg-black/5 text-[#545458]" };
  if (!r.invoice) return { text: "Без счёта", tone: "bg-black/5 text-[#545458]" };
  if (r.invoice.paidMinor >= r.invoice.amountMinor) return { text: "Оплачено", tone: "bg-emerald-50 text-emerald-700" };
  return { text: r.invoice.paidMinor ? "Частично" : "Ждёт оплаты", tone: "bg-amber-50 text-amber-700" };
}

/** Полоса «получено из выставленного» — видно, сколько ещё собрать */
function PaidBar({ paid, total }: { paid: number; total: number }) {
  const pct = total > 0 ? Math.min(100, Math.round(paid / total * 100)) : 0;
  return <div className="h-1.5 rounded-full bg-black/[0.06] overflow-hidden"><div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} /></div>;
}

/** День и месяц крупно — по ним встречу находят в списке глазами */
function DateChip({ m }: { m: MastermindMeetingView }) {
  const d = new Date(m.date);
  const day = d.toLocaleDateString("ru-RU", { day: "numeric", timeZone: "Europe/Moscow" });
  const month = d.toLocaleDateString("ru-RU", { month: "short", timeZone: "Europe/Moscow" }).replace(".", "");
  return <div className="w-12 shrink-0 rounded-xl bg-black/[0.04] py-1.5 text-center leading-none">
    <p className="text-[18px] font-semibold text-[#111]">{day}</p><p className="mt-1 text-[11px] uppercase text-[#545458]">{month}</p>
  </div>;
}

type Tab = "upcoming" | "past" | "archive" | "analytics";

/**
 * Мастермайнды: встречи групп, участники, счета и посещаемость.
 *
 * Раньше на экране одновременно были два переключателя (встречи/аналитика и
 * предстоящие/прошедшие/архив), поиск, выбор группы, а у каждого участника —
 * до шести кнопок и выпадающий список посещения. Теперь одна строка вкладок,
 * у участника — одна главная кнопка по ситуации (выставить счёт, записать
 * оплату) и отметка «пришёл / не пришёл», остальное — в меню «⋯».
 */
export default function MastermindPage() {
  const [data, setData] = useState<MastermindData | null>(null), [error, setError] = useState("");
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>("upcoming"), [groupId, setGroupId] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<{ meeting?: MastermindMeetingView; next?: boolean } | null>(null);
  const [billing, setBilling] = useState<{ registration: MastermindRegistrationView; refund?: boolean } | null>(null);
  const [historyOf, setHistoryOf] = useState<MastermindRegistrationView | null>(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => fetch("/api/mastermind", { cache: "no-store" }).then(readResponse<MastermindData>).then(result => {
    setData(result);
    const now = new Date();
    setSelectedId(current => current && result.meetings.some(m => m.id === current) ? current :
      result.meetings.find(m => m.isActive && meetingEnd(m) >= now)?.id || result.meetings.at(-1)?.id || null);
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

  const now = new Date();
  const groupMeetings = (data?.meetings || []).filter(m => !groupId || m.group.id === groupId);
  // Прошла встреча — когда закончилась: выезд, который идёт сейчас, ещё «предстоящий»
  const inTab = (m: MastermindMeetingView, t: Tab) =>
    t === "archive" ? !m.isActive : m.isActive && (t === "upcoming" ? meetingEnd(m) >= now : meetingEnd(m) < now);
  const listed = tab === "analytics" ? [] : groupMeetings.filter(m => inTab(m, tab))
    .sort((a, b) => tab === "upcoming" ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date));
  const meeting = listed.find(m => m.id === selectedId) ?? listed[0];
  const registrations = meeting?.registrations || [];
  const groupMembers = data?.groups.find(g => g.id === meeting?.group.id)?.memberships || [];
  const memberIds = new Set(groupMembers.map(m => m.user.id));
  const guests = meeting?.guests || [];
  const stats = meeting ? mastermindStats([meeting]) : null;
  const canPay = !!data?.canManagePayments;

  return <div className="space-y-4">
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-2.5">
        <PageIcon />
        <h1 className="page-title">Мастермайнд</h1>
        <PageHelp title="Мастермайнд" description="Платные встречи групп: участники, счета, оплаты и посещаемость." sections={[
          { icon: "📅", title: "Встреча и её период", body: "У встречи есть начало и, по желанию, окончание — например, выезд с 01.10 06:00 до 03.10 18:00. Пока период идёт, встреча помечена «Идёт сейчас» и остаётся среди предстоящих." },
          { icon: "👥", title: "Участники", body: "При создании во встречу попадает текущий состав группы. Кнопка «Добавить» у списка участников: участник группы, резидент из другой группы или гость не из клуба. История прошлых встреч сохраняется." },
          { icon: "🙋", title: "Гости", body: "Резидент из другой группы приходит гостем на одну встречу: счёт, оплата и посещение — как у участников, в следующую встречу группы он не переносится. Гость не из клуба записывается по имени и телефону, без карточки резидента — рассылки и подбор пар его не касаются." },
          { icon: "💳", title: "Счета и оплаты", body: "Главная кнопка у участника подсказывает следующий шаг: выставить счёт или записать оплату. Возврат, печать счёта, история оплат и отмена участия — в меню «⋯». Счета записывает супер-администратор." },
          { icon: "➡️", title: "Следующая встреча", body: "В меню «⋯» у встречи: создаёт новую встречу той же группы с текущим составом и отдельными счетами." },
        ]} />
      </div>
      <Button onClick={() => setForm({})} disabled={!data}><Plus className="h-4 w-4" />Создать встречу</Button>
    </div>

    {/* Одна строка: вкладки слева, группа справа */}
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06]">
      <div className="flex gap-1 overflow-x-auto">
        {([["upcoming", "Предстоящие"], ["past", "Прошедшие"], ["archive", "Архив"], ["analytics", "Аналитика"]] as const).map(([key, label]) => {
          const n = key === "analytics" ? 0 : groupMeetings.filter(m => inTab(m, key)).length;
          return <button key={key} onClick={() => setTab(key)}
            className={`shrink-0 px-3 py-2 text-[13px] border-b-2 -mb-px transition-colors ${tab === key ? "border-[#111] text-[#111] font-medium" : "border-transparent text-[#6e6e73] hover:text-[#111]"}`}>
            {label}{n > 0 && <span className="ml-1 text-[#86868b] font-normal">{n}</span>}
          </button>;
        })}
      </div>
      <select aria-label="Фильтр по группе" className="mb-1.5 h-8 rounded-lg border border-black/10 bg-white/80 px-2 text-[13px] max-w-60" value={groupId} onChange={e => setGroupId(e.target.value)}>
        <option value="">Все группы</option>{data?.groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
      </select>
    </div>

    <ErrorMessage message={error} />
    {loading ? <p className="p-10 text-center text-[#545458]">Загружаем мастермайнды…</p>
      : !data ? <Button onClick={() => load().catch(e => setError(errorText(e)))}>Повторить загрузку</Button>
      : tab === "analytics" ? <Statistics meetings={groupMeetings} />
      : !listed.length ? <div className={`${boxClass} p-10 text-center`}>
          <UsersRound className="mx-auto h-7 w-7 text-[#a1a1a6]" />
          <p className="mt-3 text-[14px] font-medium">{tab === "upcoming" ? "Предстоящих встреч нет" : tab === "past" ? "Прошедших встреч нет" : "Архив пуст"}</p>
          {tab === "upcoming" && <Button className="mt-4" size="sm" onClick={() => setForm({})}><Plus className="h-3.5 w-3.5" />Создать встречу</Button>}
        </div>
      : <div className="grid lg:grid-cols-[300px_minmax(0,1fr)] gap-4 items-start">
        {/* Список встреч: дата, название, сколько собрано */}
        <div className="space-y-2 min-w-0">{listed.map(m => {
          const s = mastermindStats([m]);
          const on = m.id === meeting?.id;
          return <button key={m.id} onClick={() => setSelectedId(m.id)}
            className={`w-full text-left rounded-2xl border p-3 transition-colors flex gap-3 ${on ? "border-[#111] bg-white" : "border-black/[0.07] bg-white/70 hover:bg-white"}`}>
            <DateChip m={m} />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-[14px] font-semibold leading-snug break-words">{m.title}</p>
              <p className="text-[12px] text-[#545458] truncate">{m.group.name}</p>
              {isOngoing(m, now) && <span className="inline-block rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">Идёт сейчас</span>}
              <div className="pt-1 space-y-1">
                <PaidBar paid={s.paidMinor} total={s.invoicedMinor} />
                <p className="text-[11px] text-[#545458]">{s.participants} уч. · получено {rub(s.paidMinor)}{s.invoicedMinor ? ` из ${rub(s.invoicedMinor)}` : ""}</p>
              </div>
            </div>
          </button>;
        })}</div>

        {meeting && stats && <div className={`${boxClass} min-w-0 overflow-hidden`}>
          {/* Шапка встречи: что, когда, где, сколько стоит */}
          <div className="p-5 space-y-3 border-b border-black/[0.06]">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[12px] text-[#545458] break-words">{meeting.group.name}{!meeting.isActive ? " · в архиве" : ""}</p>
                <h2 className="text-[20px] font-semibold leading-tight break-words mt-0.5">{meeting.title}</h2>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button size="sm" variant="outline" onClick={() => setForm({ meeting })}><Edit2 className="h-3.5 w-3.5" />Изменить</Button>
                <Menu trigger={<Button size="sm" variant="ghost" aria-label="Ещё действия со встречей"><MoreHorizontal className="h-4 w-4" /></Button>}>
                  {meeting.group.isActive && <MenuItem icon={ArrowRight} onSelect={() => setForm({ meeting, next: true })} hint="Та же группа, текущий состав, новые счета">Следующая встреча</MenuItem>}
                  <MenuItem icon={Archive} onSelect={() => run(`/api/mastermind/${meeting.id}`, "PATCH", { isActive: !meeting.isActive })}>
                    {meeting.isActive ? "Убрать в архив" : "Вернуть из архива"}
                  </MenuItem>
                </Menu>
              </div>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[13px] text-[#3f3f44]">
              <span className="flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5 text-[#6e6e73]" />{formatPeriod(meeting.date, meeting.endDate)} МСК</span>
              {isOngoing(meeting, now) && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">Идёт сейчас</span>}
              {meeting.location && <span className="flex items-center gap-1.5 min-w-0 break-words"><MapPin className="h-3.5 w-3.5 shrink-0 text-[#6e6e73]" />{meeting.location}</span>}
              <span className="flex items-center gap-1.5"><Wallet className="h-3.5 w-3.5 text-[#6e6e73]" />{meeting.priceMinor ? `${rub(meeting.priceMinor)} с участника` : "стоимость не задана"}</span>
            </div>
            {meeting.description && <p className="text-[13px] text-[#3f3f44] whitespace-pre-wrap break-words line-clamp-4">{meeting.description}</p>}

            {/* Три числа, ради которых открывают встречу */}
            <div className="grid grid-cols-3 gap-2 pt-1">
              {[
                { label: "Участников", value: String(stats.participants + guests.length), hint: [stats.guests ? `гостей ${stats.guests}` : "", stats.withoutInvoice ? `${stats.withoutInvoice} без счёта` : "у всех есть счёт"].filter(Boolean).join(" · ") },
                { label: "Получено", value: rub(stats.paidMinor), hint: `выставлено ${rub(stats.invoicedMinor)}` },
                { label: "Осталось собрать", value: rub(stats.debtMinor), hint: stats.attended + stats.absent ? `пришли ${stats.attended} из ${stats.attended + stats.absent}` : "посещение не отмечено" },
              ].map(t => <div key={t.label} className="rounded-xl bg-black/[0.03] px-3 py-2.5 min-w-0">
                <p className="text-[11px] text-[#545458]">{t.label}</p>
                <p className="text-[16px] font-semibold mt-0.5 truncate">{t.value}</p>
                <p className="text-[11px] text-[#6e6e73] mt-0.5 truncate">{t.hint}</p>
              </div>)}
            </div>
            <PaidBar paid={stats.paidMinor} total={stats.invoicedMinor} />
          </div>

          {/* Участники: имя, статус оплаты, посещение, один главный шаг и «⋯» */}
          <div className="flex items-center justify-between gap-2 px-5 pt-4 pb-1">
            <div className="flex items-center gap-2">
              <h3 className="text-[13px] font-semibold">Участники</h3>
              {meeting.isActive && <Button size="sm" variant="ghost" disabled={busy || !data} onClick={() => setAdding(true)}><UserPlus className="h-3.5 w-3.5" />Добавить</Button>}
            </div>
            {/* Счёт каждому по очереди — это десяток одинаковых нажатий. Одной кнопкой
                выставляем всем, у кого счёта ещё нет, по цене встречи */}
            {canPay && meeting.isActive && meeting.priceMinor > 0 && stats.withoutInvoice > 1 && (
              <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
                const targets = registrations.filter(r => !r.cancelled && !r.invoice);
                if (!await ask(`Выставить счёт на ${rub(meeting.priceMinor)} каждому без счёта — ${targets.length} чел.?`)) return;
                for (const r of targets) {
                  try { await action(`/api/mastermind/${meeting.id}/participants/${r.id}/invoice`, "POST", { amount: String(meeting.priceMinor / 100) }); }
                  catch (e) { setError(`${personName(r.user)}: ${errorText(e)}`); break; }
                }
              }}><Receipt className="h-3.5 w-3.5" />Счёт всем без счёта · {stats.withoutInvoice}</Button>
            )}
          </div>
          <div className="divide-y divide-black/[0.05]">
            {!registrations.length && <p className="p-5 text-[13px] text-[#545458]">В группе пока нет действующих резидентов. Добавьте их в разделе <Link className="underline" href="/club-groups">«Группы»</Link> или пригласите гостей кнопкой «Добавить».</p>}
            {registrations.map(r => {
              const st = payState(r);
              const due = r.invoice ? r.invoice.amountMinor - r.invoice.paidMinor : 0;
              const primary = !canPay || r.cancelled ? null
                : !r.invoice ? (meeting.isActive ? { label: "Выставить счёт", icon: Receipt, go: () => setBilling({ registration: r }) } : null)
                : due > 0 ? { label: "Записать оплату", icon: Wallet, go: () => setBilling({ registration: r }) } : null;
              const canToggleCancel = !r.cancelled || (meeting.isActive && (r.isGuest || memberIds.has(r.userId)));
              const paidSome = (r.invoice?.paidMinor || 0) > 0;
              return <div key={r.id} className={`px-5 py-3 flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-2 ${r.cancelled ? "opacity-60" : ""}`}>
                <div className="min-w-0 flex-1">
                  <CardLink kind="user" id={r.userId} title="Открыть карточку" className="text-left text-[14px] font-medium break-words hover:underline">{personName(r.user)}</CardLink>
                  {r.isGuest && <span className="ml-2 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700 align-middle" title="Резидент из другой группы — гость этой встречи">гость</span>}
                  <p className="text-[12px] text-[#6e6e73] truncate">
                    {r.invoice ? `${r.invoice.number} · ${rub(r.invoice.amountMinor)}${due > 0 && r.invoice.paidMinor > 0 ? ` · осталось ${rub(due)}` : ""}${r.invoice.dueAt && due > 0 ? ` · до ${formatMsk(r.invoice.dueAt, { hour: undefined, minute: undefined })}` : ""}` : r.user.bizField || ""}
                  </p>
                </div>
                <span className={`rounded-full px-2.5 py-1 text-[11px] font-medium shrink-0 ${st.tone}`}>{st.text}</span>

                {/* Посещение — два нажатия вместо выпадающего списка */}
                {!r.cancelled && <AttendanceToggle value={r.attended} name={personName(r.user)} busy={busy}
                  onChange={v => run(`/api/mastermind/${meeting.id}/participants/${r.id}`, "PATCH", { attended: v })} />}

                <div className="flex items-center gap-1 shrink-0 ml-auto sm:ml-0">
                  {primary && <Button size="sm" variant="outline" onClick={primary.go}><primary.icon className="h-3.5 w-3.5" />{primary.label}</Button>}
                  <Menu trigger={<Button size="sm" variant="ghost" aria-label={`Действия: ${personName(r.user)}`}><MoreHorizontal className="h-4 w-4" /></Button>}>
                    {r.invoice && <MenuItem icon={Printer} onSelect={() => window.open(`/api/mastermind/invoices/${r.invoice!.id}/print`, "_blank", "noopener")}>Печать счёта</MenuItem>}
                    {r.invoice && r.invoice.payments.length > 0 && <MenuItem icon={History} onSelect={() => setHistoryOf(r)}>История оплат · {r.invoice.payments.length}</MenuItem>}
                    {canPay && !r.cancelled && paidSome && <MenuItem icon={RotateCcw} onSelect={() => setBilling({ registration: r, refund: true })}>Оформить возврат</MenuItem>}
                    {canToggleCancel && <>
                      <MenuSeparator />
                      <MenuItem icon={r.cancelled ? Undo2 : UserX} danger={!r.cancelled}
                        hint={!r.cancelled && paidSome ? "Сначала оформите возврат оплаты" : undefined}
                        onSelect={() => { if (!r.cancelled && paidSome) return; run(`/api/mastermind/${meeting.id}/participants/${r.id}`, "PATCH", { cancelled: !r.cancelled }); }}>
                        {r.cancelled ? "Вернуть участника" : "Отменить участие"}
                      </MenuItem>
                    </>}
                    <MenuItem icon={UsersRound} onSelect={() => window.open(`/users/${r.userId}`, "_self")}>Открыть карточку</MenuItem>
                  </Menu>
                </div>
              </div>;
            })}
          </div>

          {/* Гости не из клуба: без счёта и карточки, только посещение и заметка */}
          {guests.length > 0 && <>
            <h3 className="px-5 pt-4 pb-1 text-[13px] font-semibold border-t border-black/[0.06]">Гости не из клуба · {guests.length}</h3>
            <div className="divide-y divide-black/[0.05]">{guests.map(g => <div key={g.id} className="px-5 py-3 flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-2">
              <div className="min-w-0 flex-1">
                <p className="text-[14px] font-medium break-words">{personName(g)}</p>
                <p className="text-[12px] text-[#6e6e73] break-words">{[g.phone, g.note, g.addedBy && `добавил(а) ${g.addedBy}`].filter(Boolean).join(" · ") || "без контактов"}</p>
              </div>
              <AttendanceToggle value={g.attended} name={personName(g)} busy={busy}
                onChange={v => run(`/api/mastermind/${meeting.id}/guests/${g.id}`, "PATCH", { attended: v })} />
              <Menu trigger={<Button size="sm" variant="ghost" aria-label={`Действия: ${personName(g)}`}><MoreHorizontal className="h-4 w-4" /></Button>}>
                <MenuItem icon={Trash2} danger onSelect={async () => {
                  if (!await ask(`Убрать гостя ${personName(g)} из встречи?`)) return;
                  run(`/api/mastermind/${meeting.id}/guests/${g.id}`, "DELETE", {});
                }}>Убрать гостя</MenuItem>
              </Menu>
            </div>)}</div>
          </>}
          {!canPay && <p className="px-5 py-3 border-t border-black/[0.06] text-[12px] text-[#6e6e73]">Счета, оплаты и возвраты записывает супер-администратор.</p>}
        </div>}
      </div>}

    {data && meeting && adding && <Modal open onClose={() => setAdding(false)} title={`Добавить на встречу · ${meeting.title}`}>
      <AddPeopleForm meeting={meeting} residents={data.residents} memberIds={memberIds} action={action} onClose={() => setAdding(false)} />
    </Modal>}
    {data && form && <Modal open onClose={() => setForm(null)} title={form.next ? "Следующая встреча группы" : form.meeting ? "Изменить встречу" : "Новая встреча"}><MeetingForm groups={data.groups} meeting={form.meeting} next={form.next} action={action} onClose={() => setForm(null)} /></Modal>}
    {meeting && billing && <Modal open onClose={() => setBilling(null)} title={billing.refund ? "Оформить возврат" : billing.registration.invoice ? "Записать оплату" : "Выставить счёт"}><BillingForm meeting={meeting} registration={billing.registration} refund={billing.refund} action={action} onClose={() => setBilling(null)} /></Modal>}
    {historyOf?.invoice && <Modal open onClose={() => setHistoryOf(null)} title={`История оплат · ${personName(historyOf.user)}`}>
      <div className="space-y-2 text-[13px]">{historyOf.invoice.payments.map(p => <div key={p.id} className="border-t border-black/[0.05] pt-2 first:border-0 first:pt-0">
        <div className="flex flex-wrap gap-x-3"><span className={p.amountMinor < 0 ? "text-red-700" : "text-emerald-700"}>{p.amountMinor < 0 ? "Возврат" : "Оплата"} {rub(Math.abs(p.amountMinor))}</span><span>{formatMsk(p.paidAt, { hour: undefined, minute: undefined })}</span><span className="text-[#545458]">{{ transfer: "Перевод", cash: "Наличные", card: "Карта" }[p.method] || p.method}</span></div>
        {p.note && <p className="mt-1 whitespace-pre-wrap break-words">{p.note}</p>}<p className="text-[11px] text-[#6e6e73] mt-1">{p.adminName}</p>
      </div>)}</div>
    </Modal>}
  </div>;
}
