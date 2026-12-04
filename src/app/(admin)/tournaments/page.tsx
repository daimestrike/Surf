"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Trophy, Plus, Loader2, Settings2, Download, Copy, ChevronDown, ChevronRight, Paperclip, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Modal } from "@/components/ui/modal";
import { PageHelp } from "@/components/ui/page-help";
import { NativeSelect } from "@/components/ui/native-select";
import { ImageField } from "@/components/ui/image-field";
import { notify, ask } from "@/components/ui/feedback";
import { PageIcon } from "@/components/admin/page-icon";
import { cn } from "@/lib/utils";
import { toMskInputValue } from "@/lib/msk";
import { STATUS_LABEL, STATUSES, PARTNER_LABEL, DEFAULT_TEXTS, TEXT_KEYS, categoryLabel, type TextKey } from "@/lib/tournament-core";

interface Tournament {
  id: string; title: string; date: string; place: string; isActive: boolean;
  poster: string | null; qrResident: string | null; qrGuest: string | null;
  chatUrl: string; channelUrl: string; feeResident: number; feeGuest: number;
  counts?: Record<string, number>;
  [key: string]: unknown;
}
interface Entry {
  id: string; status: string; statusReason: string; fullName: string; tgName: string; username: string | null; telegramId: string;
  phone: string | null; entrepreneur: boolean | null; category: string | null; categoryAgreed: boolean | null;
  partner: string | null; partnerInfo: string; racket: boolean | null; kids: boolean | null;
  fee: number | null; receiptFile: string | null; receiptAt: string | null; submittedAt: string | null; paidAt: string | null;
  note: string; resident: string | null;
}
interface BotRef { id: string; username: string; displayName: string }

const STATUS_TONE: Record<string, string> = {
  draft: "bg-black/[0.05] text-[#6e6e73]",
  new: "bg-sky-50 text-sky-700",
  awaiting_payment: "bg-amber-50 text-amber-700",
  receipt: "bg-violet-50 text-violet-700",
  paid: "bg-emerald-50 text-emerald-700",
  rejected: "bg-red-50 text-red-600",
  cancelled: "bg-black/[0.05] text-[#86868b]",
};

const TEXT_LABEL: Record<TextKey, string> = {
  welcomeText: "Приветствие (под афишей)",
  notEntrepreneurText: "Отказ: не предприниматель",
  categoryBText: "Условия для категорий B и B+",
  racketText: "Если нет своей ракетки",
  kidsText: "Детская тренировка",
  doneText: "Заявка зафиксирована",
  paymentText: "Реквизиты — текст к QR",
  paidText: "Оплата подтверждена",
};

const rub = (n: number) => `${n.toLocaleString("ru-RU")} ₽`;
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" }) : "");
const yn = (v: boolean | null) => (v === true ? "да" : v === false ? "нет" : "—");

const HELP = [
  { icon: "🤖", title: "Бот", body: "Отдельный Telegram-бот: создайте его в @BotFather, добавьте в «Боты» и отметьте модуль «Турнир». Участники приходят по ссылке регистрации — она здесь, у турнира." },
  { icon: "📝", title: "Анкета", body: "ФИО, телефон, предприниматель ли, игровая категория, напарник, ракетка, детская тренировка. Не предприниматель — вежливый отказ и ссылка на открытый канал. B и B+ — условие «пара не выше 7.0» и согласие." },
  { icon: "💳", title: "Оплата", body: "Заявка приходит организатору в Telegram с кнопками взноса: резидент или гость. Бот отправляет участнику текст и QR. Резидент клуба помечен — найден по Telegram или телефону." },
  { icon: "🧾", title: "Чек", body: "Участник присылает чек фото или файлом — организатор видит его в Telegram и здесь. «Подтвердить оплату» — участнику «ждём вас» и ссылка на чат; «Чек не подходит» — просьба прислать заново." },
  { icon: "✏️", title: "Тексты", body: "В настройках турнира меняются все тексты бота, взносы, ссылки и QR. Пустое поле — текст по умолчанию. В текстах можно писать {дата}, {место}, {турнир}, а в реквизитах — {сумма}." },
];

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (!res.ok) { notify(data?.error ?? `HTTP ${res.status}`); return null; }
  return data;
}

export default function TournamentsPage() {
  const [list, setList] = useState<Tournament[] | null>(null);
  const [bots, setBots] = useState<BotRef[]>([]);
  const [selected, setSelected] = useState<string>("");
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [filter, setFilter] = useState<string>("all");
  const [editing, setEditing] = useState<Tournament | "new" | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // Счётчики перезагрузки: загрузка идёт в эффекте, а кнопки только просят её повторить
  const [listVersion, setListVersion] = useState(0);
  const [entriesVersion, setEntriesVersion] = useState(0);
  const loadList = useCallback(() => setListVersion(v => v + 1), []);
  const loadEntries = useCallback(() => setEntriesVersion(v => v + 1), []);

  useEffect(() => {
    let alive = true;
    fetch("/api/tournaments").then(r => (r.ok ? r.json() : { tournaments: [], bots: [] })).then(d => {
      if (!alive) return;
      setList(d.tournaments);
      setBots(d.bots);
      setSelected(cur => cur && d.tournaments.some((t: Tournament) => t.id === cur) ? cur : d.tournaments[0]?.id ?? "");
    }).catch(() => alive && setList([]));
    return () => { alive = false; };
  }, [listVersion]);

  useEffect(() => {
    if (!selected) return;
    let alive = true;
    fetch(`/api/tournaments/${selected}`).then(r => (r.ok ? r.json() : { entries: [] }))
      .then(d => alive && setEntries(d.entries)).catch(() => alive && setEntries([]));
    return () => { alive = false; };
  }, [selected, entriesVersion]);

  const t = list?.find(x => x.id === selected) ?? null;
  const submitted = useMemo(() => (entries ?? []).filter(e => e.status !== "draft"), [entries]);
  const drafts = (entries ?? []).length - submitted.length;
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const e of submitted) c[e.status] = (c[e.status] ?? 0) + 1;
    return c;
  }, [submitted]);
  const shown = filter === "all" ? submitted : submitted.filter(e => e.status === filter);
  const paidSum = submitted.filter(e => e.status === "paid").reduce((s, e) => s + (e.fee ?? 0), 0);
  const bot = bots[0];
  const link = bot && t ? `https://t.me/${bot.username}?start=t_${t.id}` : "";

  const act = async (e: Entry, body: Record<string, unknown>, confirm?: string) => {
    if (confirm && !await ask(confirm, { confirm: "Да" })) return;
    setBusy(e.id);
    const r = await send(`/api/tournaments/entries/${e.id}`, "PATCH", body);
    setBusy(null);
    if (r) {
      if (r.notified === false) notify(`Сохранено, но участнику не дошло: ${r.error ?? ""}`);
      loadEntries();
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5">
          <PageIcon />
          <h1 className="page-title">Турниры</h1>
          <PageHelp title="Турниры" description="Регистрация на турниры через отдельного Telegram-бота: анкета, взнос, чек и подтверждение оплаты." sections={HELP} />
        </div>
        <Button onClick={() => setEditing("new")}><Plus className="h-4 w-4" />Новый турнир</Button>
      </div>

      {list !== null && bots.length === 0 && (
        <div className="surface p-4 flex gap-3 items-start border-amber-200 bg-amber-50/60">
          <AlertTriangle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
          <p className="text-[13px] text-[#4a4a4f]">
            Нет бота с модулем «Турнир». Создайте бота в @BotFather, затем в разделе «Боты» добавьте его токен и отметьте «Турнир».
            Получатели уведомлений этого бота — организаторы: им приходят заявки и чеки с кнопками.
          </p>
        </div>
      )}

      {list === null ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-[#86868b]" /></div>
      ) : list.length === 0 ? (
        <div className="surface flex flex-col items-center py-14 px-6 text-center">
          <Trophy className="h-9 w-9 text-[#a1a1a6] mb-3" />
          <p className="text-[14px] font-medium text-[#111]">Турниров пока нет</p>
          <p className="text-[13px] text-[#6e6e73] mt-1 max-w-md">Создайте турнир: дата, место, взносы и QR. Тексты бота уже заполнены по описанию механики — их можно поменять.</p>
          <Button className="mt-4" onClick={() => setEditing("new")}><Plus className="h-4 w-4" />Создать турнир</Button>
        </div>
      ) : (
        <>
          <div className="flex gap-2 flex-wrap">
            {list.map(x => (
              <button key={x.id} onClick={() => { if (x.id !== selected) setEntries(null); setSelected(x.id); setFilter("all"); setOpen(null); }}
                className={cn("rounded-xl border px-3 py-1.5 text-left", x.id === selected ? "border-black/30 bg-white shadow-sm" : "border-black/10 bg-white/60 hover:bg-white")}>
                <span className="block text-[13px] font-medium text-[#111]">{x.title}{!x.isActive && <span className="text-[#86868b] font-normal"> · выключен</span>}</span>
                <span className="block text-[11px] text-[#86868b]">{when(x.date)}{x.place ? ` · ${x.place}` : ""}</span>
              </button>
            ))}
          </div>

          {t && (
            <div className="surface p-4 space-y-3">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <h2 className="text-[15px] font-semibold text-[#111]">{t.title}</h2>
                  <p className="text-[12px] text-[#6e6e73]">{when(t.date)}{t.place ? ` · ${t.place}` : ""} · взнос {rub(t.feeResident)} резидент / {rub(t.feeGuest)} гость</p>
                  {!t.isActive && <p className="text-[12px] text-amber-700 mt-1">Выключен: бот на него не регистрирует.</p>}
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => setEditing(t)}><Settings2 className="h-3.5 w-3.5" />Настройки и тексты</Button>
                  <a href={`/api/tournaments/${t.id}?format=xlsx`} download className="inline-flex items-center gap-1.5 h-7 px-2.5 text-[12px] rounded-xl border border-black/10 bg-white/80 hover:bg-white"><Download className="h-3.5 w-3.5" />Excel</a>
                </div>
              </div>
              {link && (
                <div className="flex items-center gap-2 text-[12px]">
                  <span className="text-[#6e6e73]">Ссылка для регистрации:</span>
                  <code className="rounded bg-black/[0.04] px-1.5 py-0.5">{link}</code>
                  <button className="text-[#6e6e73] hover:text-[#111]" title="Скопировать" onClick={() => { void navigator.clipboard.writeText(link); notify("Ссылка скопирована", "success"); }}><Copy className="h-3.5 w-3.5" /></button>
                </div>
              )}
              <div className="flex gap-1.5 flex-wrap">
                <Chip active={filter === "all"} onClick={() => setFilter("all")}>Все заявки · {submitted.length}</Chip>
                {STATUSES.filter(s => s !== "draft" && counts[s]).map(s => (
                  <Chip key={s} active={filter === s} onClick={() => setFilter(s)}>{STATUS_LABEL[s]} · {counts[s]}</Chip>
                ))}
                {drafts > 0 && <span className="text-[12px] text-[#86868b] self-center">ещё {drafts} заполняют анкету</span>}
                {paidSum > 0 && <span className="text-[12px] text-emerald-700 self-center ml-auto">оплачено {rub(paidSum)}</span>}
              </div>
            </div>
          )}

          {entries === null ? (
            <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-[#86868b]" /></div>
          ) : shown.length === 0 ? (
            <p className="text-[13px] text-[#86868b] px-1">Заявок пока нет.</p>
          ) : (
            <div className="surface overflow-hidden divide-y divide-black/[0.05]">
              {shown.map(e => (
                <div key={e.id}>
                  <div className="flex items-center gap-3 px-4 py-2.5 flex-wrap">
                    <button onClick={() => setOpen(open === e.id ? null : e.id)} className="flex items-center gap-2 min-w-0 flex-1 text-left">
                      {open === e.id ? <ChevronDown className="h-3.5 w-3.5 text-[#86868b] shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 text-[#86868b] shrink-0" />}
                      <span className="min-w-0">
                        <span className="block text-[13px] font-medium text-[#111] truncate">
                          {e.fullName || e.tgName}
                          {e.username && <span className="text-[#86868b] font-normal"> @{e.username}</span>}
                          {e.resident && <span className="ml-1.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] text-emerald-700 font-normal">резидент</span>}
                        </span>
                        <span className="block text-[11px] text-[#86868b] truncate">
                          {e.phone ?? "без телефона"} · {categoryLabel(e)} · напарник: {e.partner ? PARTNER_LABEL[e.partner] : "—"}
                        </span>
                      </span>
                    </button>
                    <span className={cn("rounded-md px-2 py-0.5 text-[11px] whitespace-nowrap", STATUS_TONE[e.status])}>
                      {STATUS_LABEL[e.status]}{e.fee && ["awaiting_payment", "receipt", "paid"].includes(e.status) ? ` · ${rub(e.fee)}` : ""}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {busy === e.id && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#86868b]" />}
                      {e.receiptFile && <a href={`/api/tournaments/entries/${e.id}/receipt`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[12px] text-[#4a4a4f] hover:text-[#111]"><Paperclip className="h-3.5 w-3.5" />Чек</a>}
                      {t && ["new", "awaiting_payment"].includes(e.status) && <>
                        <Button size="sm" variant="outline" disabled={busy === e.id} onClick={() => act(e, { action: "requisites", kind: "resident" }, `Отправить реквизиты на ${rub(t.feeResident)} (резидент)?`)}>{rub(t.feeResident)}</Button>
                        <Button size="sm" variant="outline" disabled={busy === e.id} onClick={() => act(e, { action: "requisites", kind: "guest" }, `Отправить реквизиты на ${rub(t.feeGuest)} (гость)?`)}>{rub(t.feeGuest)}</Button>
                      </>}
                      {["receipt", "awaiting_payment"].includes(e.status) && (
                        <Button size="sm" disabled={busy === e.id} onClick={() => act(e, { action: "confirm" }, "Подтвердить оплату? Участнику придёт «ждём вас на турнире» и ссылка на чат.")}>Подтвердить оплату</Button>
                      )}
                      {e.status === "receipt" && (
                        <Button size="sm" variant="ghost" disabled={busy === e.id} onClick={() => act(e, { action: "badReceipt" }, "Чек не подходит? Участника попросим прислать его заново.")}>Чек не подходит</Button>
                      )}
                    </div>
                  </div>
                  {open === e.id && <EntryDetails e={e} onSave={body => act(e, body)} />}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {editing && (
        <TournamentForm
          initial={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={id => { setEditing(null); loadList(); setSelected(id); loadEntries(); }}
          onDeleted={() => { setEditing(null); setSelected(""); loadList(); }}
        />
      )}
    </div>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className={cn("rounded-lg px-2.5 py-1 text-[12px]", active ? "bg-[#111] text-white" : "bg-black/[0.05] text-[#4a4a4f] hover:bg-black/[0.08]")}>{children}</button>
  );
}

function EntryDetails({ e, onSave }: { e: Entry; onSave: (body: Record<string, unknown>) => void }) {
  const [note, setNote] = useState(e.note);
  return (
    <div className="px-11 pb-3 grid gap-3 sm:grid-cols-2 text-[12px] text-[#4a4a4f]">
      <div className="space-y-0.5">
        <p>Предприниматель: {yn(e.entrepreneur)}</p>
        <p>Категория: {categoryLabel(e)}</p>
        <p>Напарник: {e.partner ? PARTNER_LABEL[e.partner] : "—"}{e.partnerInfo ? ` — ${e.partnerInfo}` : ""}</p>
        <p>Своя ракетка: {yn(e.racket)} · Детская тренировка: {e.kids === true ? "интересно" : e.kids === false ? "не актуально" : "—"}</p>
        {e.resident && <p>Резидент клуба: {e.resident}</p>}
        <p className="text-[#86868b]">Подана {when(e.submittedAt)}{e.receiptAt ? ` · чек ${when(e.receiptAt)}` : ""}{e.paidAt ? ` · оплачено ${when(e.paidAt)}` : ""}</p>
        {e.statusReason && <p className="text-red-600">Причина: {e.statusReason}</p>}
      </div>
      <div className="space-y-2">
        <Textarea value={note} onChange={ev => setNote(ev.target.value)} onBlur={() => note !== e.note && onSave({ note })} placeholder="Заметка организатора: созвонились, подобрали напарника…" className="min-h-[60px] text-[12px]" />
        <label className="flex items-center gap-2">
          <span className="text-[#86868b]">Статус вручную:</span>
          <NativeSelect value={e.status} onChange={ev => onSave({ status: ev.target.value })} className="w-[180px]">
            {STATUSES.map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </NativeSelect>
        </label>
        <p className="text-[11px] text-[#86868b]">Ручная смена статуса участнику ничего не пишет.</p>
      </div>
    </div>
  );
}

function TournamentForm({ initial, onClose, onSaved, onDeleted }: {
  initial: Tournament | null; onClose: () => void; onSaved: (id: string) => void; onDeleted: () => void;
}) {
  const [f, setF] = useState(() => ({
    title: initial?.title ?? "Бизнес-турнир по паделу",
    date: initial ? toMskInputValue(initial.date) : "",
    place: initial?.place ?? "",
    isActive: initial?.isActive ?? true,
    feeResident: String(initial?.feeResident ?? 2500),
    feeGuest: String(initial?.feeGuest ?? 4000),
    chatUrl: initial?.chatUrl ?? "",
    channelUrl: initial?.channelUrl ?? "",
    poster: initial?.poster ?? "",
    qrResident: initial?.qrResident ?? "",
    qrGuest: initial?.qrGuest ?? "",
    ...Object.fromEntries(TEXT_KEYS.map(k => [k, String(initial?.[k] ?? "")])) as Record<TextKey, string>,
  }));
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof f>) => setF(cur => ({ ...cur, ...patch }));

  const save = async () => {
    setBusy(true);
    const body = { ...f, feeResident: Number(f.feeResident), feeGuest: Number(f.feeGuest), poster: f.poster || null, qrResident: f.qrResident || null, qrGuest: f.qrGuest || null };
    const r = await send(initial ? `/api/tournaments/${initial.id}` : "/api/tournaments", initial ? "PATCH" : "POST", body);
    setBusy(false);
    if (r) { notify("Сохранено", "success"); onSaved(r.id); }
  };

  const remove = async () => {
    if (!initial || !await ask(`Удалить турнир «${initial.title}» вместе со всеми заявками? Это нельзя отменить.`, { confirm: "Удалить", danger: true })) return;
    if (await send(`/api/tournaments/${initial.id}`, "DELETE")) onDeleted();
  };

  const label = "text-[11px] font-medium text-[#636366] block mb-1";
  return (
    <Modal open onClose={onClose} title={initial ? "Настройки турнира" : "Новый турнир"} width="lg">
      <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2"><label className={label}>Название</label><Input value={f.title} onChange={e => set({ title: e.target.value })} /></div>
          <div><label className={label}>Дата и время (МСК)</label><Input type="datetime-local" value={f.date} onChange={e => set({ date: e.target.value })} /></div>
          <div><label className={label}>Место</label><Input value={f.place} onChange={e => set({ place: e.target.value })} placeholder="360 Padel" /></div>
          <div><label className={label}>Взнос резидента, ₽</label><Input type="number" min={0} value={f.feeResident} onChange={e => set({ feeResident: e.target.value })} /></div>
          <div><label className={label}>Взнос гостя, ₽</label><Input type="number" min={0} value={f.feeGuest} onChange={e => set({ feeGuest: e.target.value })} /></div>
          <div><label className={label}>Закрытый чат участников</label><Input value={f.chatUrl} onChange={e => set({ chatUrl: e.target.value })} placeholder="https://t.me/+…" /></div>
          <div><label className={label}>Открытый канал КВАНТУМ</label><Input value={f.channelUrl} onChange={e => set({ channelUrl: e.target.value })} placeholder="https://t.me/…" /></div>
          <label className="flex items-center gap-2 text-[13px] sm:col-span-2">
            <input type="checkbox" checked={f.isActive} onChange={e => set({ isActive: e.target.checked })} />
            Регистрация открыта — бот записывает на этот турнир
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div><label className={label}>Афиша</label><ImageField value={f.poster} onChange={v => set({ poster: v })} onError={m => notify(m)} hint="В приветствии бота" /></div>
          <div><label className={label}>QR — резидент</label><ImageField value={f.qrResident} onChange={v => set({ qrResident: v })} onError={m => notify(m)} hint="К реквизитам на взнос резидента" /></div>
          <div><label className={label}>QR — гость</label><ImageField value={f.qrGuest} onChange={v => set({ qrGuest: v })} onError={m => notify(m)} hint="Нет — отправим резидентский" /></div>
        </div>
        <div className="space-y-3">
          <p className="text-[12px] text-[#6e6e73]">Тексты бота. Пустое поле — текст по умолчанию (он виден серым). Можно писать {"{дата}"}, {"{место}"}, {"{турнир}"}, в реквизитах — {"{сумма}"}.</p>
          {TEXT_KEYS.map(k => (
            <div key={k}>
              <label className={label}>{TEXT_LABEL[k]}</label>
              <Textarea value={f[k]} onChange={e => set({ [k]: e.target.value } as Partial<typeof f>)} placeholder={DEFAULT_TEXTS[k]} className="min-h-[80px] text-[12px]" />
            </div>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 pt-4">
        {initial ? <Button variant="ghost" className="text-red-600" onClick={remove}>Удалить турнир</Button> : <span />}
        <div className="flex gap-2">
          <Button variant="outline" onClick={onClose}>Отмена</Button>
          <Button onClick={save} disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Сохранить</Button>
        </div>
      </div>
    </Modal>
  );
}
