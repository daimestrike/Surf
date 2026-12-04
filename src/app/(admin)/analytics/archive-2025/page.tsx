"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, ChevronDown, Download, Loader2, RotateCcw, Upload } from "lucide-react";
import { PageHelp } from "@/components/ui/page-help";
import { Stat } from "@/components/admin/charts";
import { Switch } from "@/components/ui/switch";
import { NativeSelect } from "@/components/ui/native-select";
import { Button } from "@/components/ui/button";
import { ask, notify } from "@/components/ui/feedback";
import { ResidentPicker, type PickableResident } from "@/components/admin/resident-picker";
import { useIsSuperAdmin } from "@/components/admin/role-context";
import { cn } from "@/lib/utils";
import type { ArchivePreview, PreviewEvent, PreviewPerson } from "@/lib/archive-2025-review";
import { ARCHIVE_YEARS, isArchiveYear, type ArchiveYear } from "@/lib/archive-2025";

type Data = ArchivePreview & { residents: PickableResident[] };
type Filter = "all" | "check" | "in" | "out";

const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: "all", label: "Все" },
  { key: "check", label: "Проверить" },
  { key: "in", label: "Переносятся" },
  { key: "out", label: "Не переносятся" },
];

type Loaded = { data: Data } | { error: string };
async function fetchPreview(year: ArchiveYear): Promise<Loaded> {
  const r = await fetch(`/api/analytics/archive-2025?year=${year}`);
  const body = await r.json().catch(() => null);
  return r.ok ? { data: body } : { error: body?.error ?? "Не удалось загрузить" };
}

const fmtDay = (iso: string) => iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("ru-RU", { day: "numeric", month: "short" }) : "без даты";
const fmtAt = (iso: string) => new Date(iso).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });

/**
 * Перенос мероприятий 2025 и 2026 годов из старой таблицы в аналитику.
 * Год — вкладкой (?year=2026); у каждого года свои отметки и свой перенос.
 *
 * Сначала просмотр: что переносится, кто узнан резидентом, кто станет гостем.
 * Отметки сохраняются сразу и видны всем, кто открывает страницу. Кнопка
 * «Перенести» записывает всё в мероприятия — аналитика подхватывает сама.
 */
export default function Archive2025Page() {
  const superAdmin = useIsSuperAdmin();
  const yearParam = useSearchParams().get("year");
  const [year, setYear] = useState<ArchiveYear>(isArchiveYear(yearParam) ? (Number(yearParam) as ArchiveYear) : 2025);
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("check");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<"" | "apply" | "rollback">("");

  // Ответ за другой год (вкладку успели переключить) не показываем
  const show = useCallback((res: Loaded) => {
    if ("error" in res) setError(res.error);
    else if (res.data.year === year) { setD(res.data); setError(""); }
  }, [year]);
  const load = useCallback(() => fetchPreview(year).then(show), [show, year]);
  useEffect(() => { fetchPreview(year).then(show); }, [show, year]);
  const pickYear = (y: ArchiveYear) => {
    if (y === year) return;
    setD(null); setOpen(null); setYear(y);
    window.history.replaceState(null, "", `?year=${y}`);
  };

  const save = useCallback(async (kind: "event" | "person", key: string, patch: Record<string, unknown> | null) => {
    const r = await fetch("/api/analytics/archive-2025", { method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch ? { kind, key, patch } : { kind, key, reset: true }) });
    if (!r.ok) notify((await r.json().catch(() => null))?.error ?? "Не удалось сохранить");
    await load();
  }, [load]);

  const peopleOf = useMemo(() => {
    const m = new Map<string, PreviewPerson[]>();
    for (const p of d?.people ?? []) m.set(p.eventKey, [...(m.get(p.eventKey) ?? []), p]);
    return m;
  }, [d]);

  const needsCheck = useCallback((e: PreviewEvent) =>
    (e.include && (!!e.check || (peopleOf.get(e.key) ?? []).some(p => p.check && p.include))) || (!e.include && !!e.date && e.residents + e.guests > 0 && !!e.check),
  [peopleOf]);

  const header = (
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex items-center gap-2.5 mr-auto min-w-0">
        <Link href="/analytics" className="page-icon" aria-label="Назад в аналитику"><ArrowLeft className="h-4 w-4" /></Link>
        <h1 className="page-title">Перенос {year}</h1>
        <PageHelp title={`Перенос ${year}`} description={`Мероприятия ${year} года из таблицы «Календарь мероприятий Q» — в аналитику.`} sections={year === 2026 ? HELP_2026 : HELP} />
      </div>
      <div className="flex rounded-lg bg-black/5 p-0.5 text-[12px]" role="tablist" aria-label="Год">
        {ARCHIVE_YEARS.map(y => (
          <button key={y} role="tab" aria-selected={y === year} onClick={() => pickYear(y)}
            className={cn("px-3 h-7 rounded-md", y === year ? "bg-white shadow-sm text-[#1d1d1f]" : "text-[#6e6e73] hover:text-[#1d1d1f]")}>
            {y}
          </button>
        ))}
      </div>
      <a href={`/api/analytics/archive-2025?format=xlsx&year=${year}`} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-black/10 bg-white/70 text-[12px] text-[#333] hover:bg-white">
        <Download className="h-3.5 w-3.5" />Excel
      </a>
    </div>
  );
  if (error) return <div className="space-y-4">{header}<p className="text-[13px] text-red-600">{error}</p></div>;
  if (!d) return <div className="space-y-4">{header}<div className="flex justify-center py-20"><Loader2 className="h-6 w-6 animate-spin text-[#86868b]" /></div></div>;

  const yes = d.events.filter(e => e.include);
  const residents = yes.reduce((n, e) => n + e.residents, 0), guests = yes.reduce((n, e) => n + e.guests, 0);
  const toCheck = d.events.filter(needsCheck).length;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = d.events.filter(e => {
    if (filter === "check" && !needsCheck(e)) return false;
    if (filter === "in" && !e.include) return false;
    if (filter === "out" && e.include) return false;
    if (!words.length) return true;
    const hay = [e.title, e.titles, e.date, e.category, ...(peopleOf.get(e.key) ?? []).flatMap(p => [p.name, p.raw, p.residentLabel])].join(" ").toLowerCase();
    return words.every(w => hay.includes(w));
  });

  const apply = async () => {
    const again = !!d.applied;
    if (!(await ask(`${again ? "Перенести заново" : "Перенести в аналитику"} ${year} год? ${yes.length} мероприятий, ${residents} резидентов и ${guests} гостей появятся в аналитике и в разделе «Мероприятия» как прошедшие. ${again ? "Прошлый перенос сначала уберётся, потом запишется заново по текущим отметкам. " : ""}В боте они не покажутся, резидентам ничего не отправится. Перед переносом делается копия базы.`, { confirm: again ? "Перенести заново" : "Перенести" }))) return;
    setBusy("apply");
    const r = await fetch("/api/analytics/archive-2025", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "apply", year }) });
    const body = await r.json().catch(() => null);
    setBusy("");
    if (r.ok) notify(`Готово: перенесено ${body.applied.counts.events + body.applied.counts.linked} мероприятий, ${body.applied.counts.residents} резидентов, ${body.applied.counts.guests} гостей`, "success");
    else notify(body?.error ?? "Не получилось перенести");
    await load();
  };

  const rollback = async () => {
    if (!(await ask(`Откатить перенос ${year} года? Перенесённые мероприятия, записи резидентов и гости из таблицы уберутся из панели и аналитики. Отметки на этой странице останутся — перенести можно будет снова. Другой год не затрагивается.`, { confirm: "Откатить", danger: true }))) return;
    setBusy("rollback");
    const r = await fetch("/api/analytics/archive-2025", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "rollback", year }) });
    setBusy("");
    notify(r.ok ? "Перенос откачен" : (await r.json().catch(() => null))?.error ?? "Не получилось откатить");
    await load();
  };

  return (
    <div className="space-y-4">
      {header}

      {!d.available ? (
        <div className="surface p-4 text-[13px] text-[#4a4a4f]">Таблица мероприятий ещё не загружена на сервер.</div>
      ) : (
        <>
          <div className={cn("surface p-4 flex flex-wrap items-center gap-3", d.changedSinceApply && "ring-1 ring-amber-300")}>
            <div className="mr-auto min-w-0 text-[13px] text-[#333] space-y-0.5">
              {d.applied ? (
                <>
                  <p className="font-medium">Перенесено {fmtAt(d.applied.at)} · {d.applied.by}</p>
                  <p className="text-[12px] text-[#6e6e73]">
                    {d.applied.counts.events} новых мероприятий{d.applied.counts.linked ? ` и ${d.applied.counts.linked} уже заведённых` : ""}, {d.applied.counts.residents} резидентов, {d.applied.counts.guests} гостей. Аналитика уже считает их.
                  </p>
                  {d.changedSinceApply && <p className="text-[12px] text-amber-700">После переноса появились правки — нажмите «Перенести заново», чтобы они попали в аналитику.</p>}
                </>
              ) : (
                <>
                  <p className="font-medium">Пока ничего не перенесено</p>
                  <p className="text-[12px] text-[#6e6e73]">Посмотрите, что переносится, поправьте отметки — они сохраняются сразу. Потом «Перенести в аналитику».</p>
                </>
              )}
            </div>
            {superAdmin ? (
              <div className="flex gap-2 shrink-0">
                {d.applied && (
                  <Button variant="outline" size="sm" onClick={rollback} disabled={!!busy}>
                    {busy === "rollback" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}Откатить
                  </Button>
                )}
                <Button size="sm" onClick={apply} disabled={!!busy || !yes.length}>
                  {busy === "apply" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                  {d.applied ? "Перенести заново" : "Перенести в аналитику"}
                </Button>
              </div>
            ) : <p className="text-[12px] text-[#86868b]">Переносит супер-администратор</p>}
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat label="Мероприятий" value={yes.length} hint={`из ${d.events.length} в таблице · ${yes.filter(e => e.linkId).length} уже в панели`} />
            <Stat label="Резидентов" value={residents} tone="good" hint={year === 2026 ? "по «Посещениям», где они заполнены" : "запись с отметкой «пришёл»"} />
            <Stat label="Гостей" value={guests} hint="без карточек, гостями мероприятия" />
            <Stat label="Проверить" value={toCheck} tone={toCheck ? "warn" : undefined} hint="мероприятий с неуверенными совпадениями" />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex gap-1 overflow-x-auto">
              {FILTERS.map(f => (
                <button key={f.key} onClick={() => setFilter(f.key)}
                  className={cn("h-8 px-3 rounded-lg text-[12px] whitespace-nowrap", filter === f.key ? "bg-[#111] text-white" : "bg-black/5 text-[#333] hover:bg-black/10")}>
                  {f.label}
                </button>
              ))}
            </div>
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Мероприятие или человек…"
              className="h-8 flex-1 min-w-[180px] rounded-lg border border-black/10 bg-white/80 px-3 text-[13px] focus:outline-none focus:ring-2 focus:ring-black/12" />
          </div>

          <div className="surface divide-y divide-black/[0.06] overflow-hidden">
            {shown.length === 0 && <p className="p-4 text-[13px] text-[#6e6e73]">{filter === "check" ? "Проверять больше нечего." : "Ничего не нашлось."}</p>}
            {shown.map(e => (
              <EventRow key={e.key} e={e} year={year} people={peopleOf.get(e.key) ?? []} data={d} open={open === e.key}
                onToggle={() => setOpen(open === e.key ? null : e.key)} save={save} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function EventRow({ e, year, people, data, open, onToggle, save }: {
  e: PreviewEvent; year: ArchiveYear; people: PreviewPerson[]; data: Data; open: boolean; onToggle: () => void;
  save: (kind: "event" | "person", key: string, patch: Record<string, unknown> | null) => Promise<void>;
}) {
  const unsure = people.filter(p => p.check && p.include).length;
  return (
    <div className={cn(!e.include && "bg-black/[0.015]")}>
      <div className="flex items-center gap-3 px-3 sm:px-4 py-2.5">
        <Switch checked={e.include} disabled={!e.date} label="Переносить" onChange={v => save("event", e.key, { include: v })} />
        <button onClick={onToggle} className="flex-1 min-w-0 text-left flex items-center gap-3">
          <span className="w-16 shrink-0 text-[12px] text-[#6e6e73] tabular-nums">{fmtDay(e.date)}</span>
          <span className="min-w-0 flex-1">
            <span className={cn("block truncate text-[13px]", e.include ? "text-[#1d1d1f] font-medium" : "text-[#86868b]")}>{e.title}</span>
            <span className="block truncate text-[11px] text-[#86868b]">
              {e.category}
              {e.linkId && <> · к «{e.linkLabel.replace(/ \(.*$/, "")}» в панели</>}
              {e.check && <span className="text-amber-700"> · {e.check}</span>}
            </span>
          </span>
          <span className="hidden sm:flex shrink-0 gap-1.5 text-[11px] text-[#6e6e73]">
            <span title="Резидентов">👤 {e.residents}</span>
            <span title="Гостей">· гостей {e.guests}</span>
            {unsure > 0 && <span className="text-amber-700">· проверить {unsure}</span>}
            {e.edited && <span className="text-[#1d1d1f]">· правлено</span>}
          </span>
          <ChevronDown className={cn("h-4 w-4 shrink-0 text-[#86868b] transition-transform", open && "rotate-180")} />
        </button>
      </div>

      {open && (
        <div className="px-3 sm:px-4 pb-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            <label className="text-[11px] text-[#6e6e73] space-y-1 lg:col-span-2">
              <span>Название</span>
              <input key={e.title} defaultValue={e.title}
                onBlur={ev => { const t = ev.target.value.trim(); if (t && t !== e.title) save("event", e.key, { title: t }); }}
                className="h-9 w-full rounded-xl border border-black/10 bg-white/80 px-3 text-[13px] text-[#1d1d1f]" />
            </label>
            <label className="text-[11px] text-[#6e6e73] space-y-1">
              <span>Дата и время (МСК)</span>
              <span className="flex gap-1.5">
                <input type="date" min={`${year}-01-01`} max={`${year}-12-31`} value={e.date} disabled={!!e.linkId}
                  onChange={ev => save("event", e.key, { date: ev.target.value })}
                  className="h-9 flex-1 min-w-0 rounded-xl border border-black/10 bg-white/80 px-2 text-[13px] text-[#1d1d1f] disabled:opacity-50" />
                <input type="time" value={e.time} placeholder="19:00" disabled={!!e.linkId}
                  onChange={ev => save("event", e.key, { time: ev.target.value })}
                  className="h-9 w-24 rounded-xl border border-black/10 bg-white/80 px-2 text-[13px] text-[#1d1d1f] disabled:opacity-50" />
              </span>
            </label>
            <label className="text-[11px] text-[#6e6e73] space-y-1">
              <span>Категория</span>
              <NativeSelect className="w-full" value={e.category} disabled={!!e.linkId} onChange={ev => save("event", e.key, { category: ev.target.value })}>
                {[...new Set([e.category, ...data.categories])].map(c => <option key={c} value={c}>{c}</option>)}
              </NativeSelect>
            </label>
            <label className="text-[11px] text-[#6e6e73] space-y-1 sm:col-span-2 lg:col-span-4">
              <span>Уже заведено в панели — добавить людей туда, а не заводить новое</span>
              <NativeSelect className="w-full" value={e.linkId} onChange={ev => save("event", e.key, { linkId: ev.target.value })}>
                <option value="">Нет — завести новое мероприятие</option>
                {data.panelEvents.map(p => <option key={p.id} value={p.id}>{p.date} · {p.title} ({p.category}, людей: {p.people})</option>)}
              </NativeSelect>
            </label>
          </div>
          <p className="text-[11px] text-[#86868b]">
            Из таблицы: {e.titles} · листы {e.sources} · ячейки {e.cells}
            {e.edited && <> · <button className="underline hover:text-[#1d1d1f]" onClick={() => save("event", e.key, null)}>вернуть как было в таблице</button></>}
          </p>

          {people.length === 0 ? <p className="text-[12px] text-[#6e6e73]">Списка людей в таблице нет.</p> : (
            <div className="rounded-xl border border-black/[0.06] divide-y divide-black/[0.06] bg-white/50">
              {people.map(p => <PersonRow key={p.key} p={p} residents={data.residents} save={save} />)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const MATCH_TONE: Record<string, string> = {
  "точно": "bg-emerald-50 text-emerald-700", "похоже": "bg-emerald-50 text-emerald-700",
  "проверить": "bg-amber-50 text-amber-700", "нет": "bg-amber-50 text-amber-700",
};

function PersonRow({ p, residents, save }: {
  p: PreviewPerson; residents: PickableResident[];
  save: (kind: "event" | "person", key: string, patch: Record<string, unknown> | null) => Promise<void>;
}) {
  const [picking, setPicking] = useState(false);
  return (
    <div className={cn("px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1.5", !p.include && "opacity-60")}>
      <Switch checked={p.include} label="Переносить" onChange={v => save("person", p.key, { include: v })} />
      <div className="min-w-[140px] flex-1">
        <p className="text-[13px] text-[#1d1d1f]">
          {p.name}
          {p.match && <span className={cn("ml-1.5 rounded-full px-1.5 py-px text-[10px]", MATCH_TONE[p.match] ?? "bg-black/5 text-[#4a4a4f]")}>{p.match}</span>}
          {p.attended && <span className="ml-1.5 rounded-full px-1.5 py-px text-[10px] bg-emerald-50 text-emerald-700" title="Отмечен «пришёл» на листе «Посещения»">пришёл</span>}
          {p.edited && <button className="ml-1.5 text-[10px] text-[#86868b] underline" onClick={() => save("person", p.key, null)}>как было</button>}
        </p>
        <p className="text-[11px] text-[#86868b]">
          {p.raw !== p.name && <>«{p.raw}» · </>}
          {[p.why, p.note].filter(Boolean).join(" · ")}
        </p>
      </div>
      <div className="flex rounded-lg bg-black/5 p-0.5 text-[12px]">
        {(["resident", "guest"] as const).map(as => (
          <button key={as} onClick={() => as === "resident" && !p.residentId ? setPicking(true) : save("person", p.key, { as })}
            className={cn("px-2.5 h-7 rounded-md", p.as === as ? "bg-white shadow-sm text-[#1d1d1f]" : "text-[#6e6e73]")}>
            {as === "resident" ? "Резидент" : "Гость"}
          </button>
        ))}
      </div>
      <div className="w-full sm:w-64">
        {picking || (p.as === "resident" || p.residentId) ? (
          <ResidentPicker residents={residents} value={p.residentId} autoFocus={picking}
            onChange={id => { setPicking(false); save("person", p.key, id ? { residentId: id, as: "resident" } : { residentId: "", as: "guest" }); }} />
        ) : <button onClick={() => setPicking(true)} className="text-[12px] text-[#6e6e73] underline hover:text-[#1d1d1f]">Это резидент — выбрать карточку</button>}
      </div>
    </div>
  );
}

const HELP = [
  { icon: "📋", title: "Что это", body: "До осени 2026 мероприятия и записи вели в таблице «Календарь мероприятий Q». Здесь разобраны её листы за 2025 год: «Записи QC», «Записи QB», июньский лист и «СтарыйКалендарь». После переноса эти мероприятия и люди считаются в аналитике наравне с новыми." },
  { icon: "✅", title: "Что делает перенос", body: "Каждое отмеченное мероприятие становится прошедшим в разделе «Мероприятия» (в боте не показывается). Резиденты — записью с отметкой «пришёл», остальные — гостями мероприятия. Новых карточек не заводится. Деньги не переносятся." },
  { icon: "📊", title: "Как это видно в аналитике", body: "Мероприятия, участники по месяцам и категориям, вовлечённость резидентов — считают перенесённое. Процент явки — нет: в таблице были записи, а отметок о приходе не было, иначе явка получилась бы 100%." },
  { icon: "🔍", title: "Что проверить", body: "Фильтр «Проверить» показывает мероприятия, где что-то неуверенно: дата в таблице расходится с заведённым в панели мероприятием или человек узнан только по имени или фамилии. «Резидент / Гость» переключается у каждого человека, карточку можно выбрать вручную." },
  { icon: "🚫", title: "Что не переносится по умолчанию", body: "Люди с «?», «не точно», «отмена» и из списков «Не пришли». Встречи групп мастермайнда и Random Coffee. Мероприятия только из календаря, без списка людей. Мероприятия без даты — впишите дату, и они станут доступны." },
  { icon: "↩️", title: "Перенести заново и откатить", body: "Отметки можно править и после переноса: «Перенести заново» уберёт прошлый перенос и запишет по текущим отметкам, без дублей. «Откатить» уберёт всё перенесённое. Перед каждым переносом делается копия базы." },
];

const HELP_2026 = [
  { icon: "📋", title: "Что это", body: "Мероприятия 2026 года из той же таблицы: «Записи QC» (январь–апрель), «Записи QB» (по месяцам, дата и время — во второй строке) и лист «Посещения» с галочками «пришёл» у резидентов (февраль–июль). У 2025 и 2026 годов свои отметки и свой перенос — друг друга они не трогают." },
  { icon: "✅", title: "«Посещения» главнее списков", body: "Где колонка «Посещений» заполнена, резидент с галочкой переносится с отметкой «пришёл», даже если в списке записи у него стоял «?». Резидент из списка без галочки по умолчанию не переносится. Гости берутся из списков записи, как в 2025 году. Колонку «Посещений» приклеиваем к мероприятию того же месяца по названию, а одинаковые («Падел с Quantum Black») — по соседним колонкам." },
  { icon: "📊", title: "Как это видно в аналитике", body: "Так же, как 2025 год: мероприятия, участники, вовлечённость — считают перенесённое, процент явки — нет. Деньги не переносятся." },
  { icon: "🗓", title: "С сентября — панель", body: "С сентября 2026 мероприятия ведут в панели, поэтому из таблицы они по умолчанию не переносятся, чтобы не задвоить. Если какого-то мероприятия в панели нет — включите его вручную." },
  { icon: "🚫", title: "Что ещё не переносится по умолчанию", body: "Отменённые («отмена» в строке даты), без даты, люди с «?» и «не точно» (если их нет в «Посещениях»). Колонки «Посещений», которые не удалось приклеить к мероприятию, показаны без даты — впишите дату, и они перенесутся отдельным мероприятием." },
  { icon: "↩️", title: "Перенести заново и откатить", body: "Как в 2025 году: «Перенести заново» убирает прошлый перенос этого года и пишет заново, «Откатить» убирает всё перенесённое за этот год. Перед каждым переносом делается копия базы." },
];
