"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Stat, Panel, HBars, SERIES } from "@/components/admin/charts";
import { CardLink } from "@/components/admin/pipeline/card-provider";
import { cn } from "@/lib/utils";
import type { AttendanceWithChange as Report } from "@/lib/attendance-data";

const MONTHS = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
const pad = (n: number) => String(n).padStart(2, "0");

/** Текущий месяц по Москве в виде "2026-11" */
function mskMonth(d = new Date()): string {
  const m = new Date(d.getTime() + 3 * 3_600_000);
  return `${m.getUTCFullYear()}-${pad(m.getUTCMonth() + 1)}`;
}
function monthRange(ym: string): { from: string; to: string } {
  const [y, m] = ym.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${ym}-01`, to: `${ym}-${pad(last)}` };
}
function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}
const monthTitle = (ym: string) => { const [y, m] = ym.split("-").map(Number); return `${MONTHS[m - 1]} ${y}`; };
const day = (iso: string) => new Date(iso).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", timeZone: "Europe/Moscow" });
const dayTime = (iso: string) => new Date(iso).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });
const signed = (n: number | null, unit: string) => (n === null ? null : `${n > 0 ? "+" : ""}${n}${unit}`);
const toneOf = (n: number | null) => (n === null || n === 0 ? undefined : n > 0 ? "good" as const : "bad" as const);
const ratio = (came: number, of: number) => (of > 0 ? `${came}/${of}` : came ? String(came) : "—");

/**
 * Посещаемость за месяц или произвольный период. Свой переключатель периода:
 * общий «3/6/12 месяцев» сверху страницы для месячного отчёта не подходит.
 */
export function AttendanceReport() {
  const [mode, setMode] = useState<"month" | "range">("month");
  const [month, setMonth] = useState(mskMonth);
  const [range, setRange] = useState(() => monthRange(mskMonth()));
  const period = useMemo(() => (mode === "month" ? monthRange(month) : range), [mode, month, range]);
  // Ответ помечен периодом, под который грузился: так «загрузка» видна без
  // отдельного флага, а ответ на старый период не перепутать с новым
  const key = `${period.from}|${period.to}`;
  const [result, setResult] = useState<{ key: string; data?: Report; error?: string } | null>(null);

  useEffect(() => {
    if (!period.from || !period.to) return;
    const controller = new AbortController();
    fetch(`/api/analytics/attendance?from=${period.from}&to=${period.to}`, { signal: controller.signal })
      .then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error || "Не удалось загрузить отчёт"); return d; })
      .then(data => setResult({ key, data }))
      .catch(e => { if (!controller.signal.aborted) setResult({ key, error: e.message }); });
    return () => controller.abort();
  }, [period, key]);

  const loading = !!period.from && !!period.to && result?.key !== key;
  const error = result?.key === key ? result.error ?? "" : "";
  const d = result?.data ?? null;
  const unmarked = d ? d.held - d.marked : 0;

  return (
    <div className="space-y-4">
      <Panel
        title="Посещаемость за период"
        hint="Только прошедшие мероприятия. Посещение — отметка «был» в карточке мероприятия и счётчик «пришли без записи»"
        right={loading ? <Loader2 className="h-4 w-4 animate-spin text-[#6e6e73]" /> : undefined}
      >
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg bg-black/[0.04] p-0.5">
            {([["month", "Месяц"], ["range", "С даты по дату"]] as const).map(([v, l]) => (
              <button key={v} type="button" onClick={() => setMode(v)}
                className={cn("px-2.5 h-7 rounded-md text-[12px] transition-colors", mode === v ? "bg-white shadow-sm text-[#111]" : "text-[#545458]")}>{l}</button>
            ))}
          </div>
          {mode === "month" ? (
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => setMonth(m => shiftMonth(m, -1))} aria-label="Предыдущий месяц"
                className="h-8 w-8 rounded-lg border border-black/10 bg-white/80 hover:bg-black/[0.03]">‹</button>
              <label className="relative">
                <span className="sr-only">Месяц</span>
                <input type="month" value={month} onChange={e => e.target.value && setMonth(e.target.value)}
                  className="h-8 rounded-lg border border-black/10 bg-white/80 px-2 text-[13px] capitalize" />
              </label>
              <button type="button" onClick={() => setMonth(m => shiftMonth(m, 1))} aria-label="Следующий месяц"
                className="h-8 w-8 rounded-lg border border-black/10 bg-white/80 hover:bg-black/[0.03]">›</button>
              <span className="ml-1 text-[12px] text-[#6e6e73] capitalize">{monthTitle(month)}</span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-[#545458]">
              с <input type="date" value={range.from} max={range.to} onChange={e => setRange(r => ({ ...r, from: e.target.value }))}
                className="h-8 rounded-lg border border-black/10 bg-white/80 px-2 text-[13px]" />
              по <input type="date" value={range.to} min={range.from} onChange={e => setRange(r => ({ ...r, to: e.target.value }))}
                className="h-8 rounded-lg border border-black/10 bg-white/80 px-2 text-[13px]" />
            </div>
          )}
        </div>
        {error && <p role="alert" className="mt-2 text-[12px] text-red-600">{error}</p>}
        {d && unmarked > 0 && (
          <p className="mt-2 text-[11.5px] text-amber-700">
            В {unmarked} из {d.held} мероприятий посещаемость не отмечена — они не идут в средние и конверсию. Отметьте «был / не пришёл» в карточке мероприятия.
          </p>
        )}
      </Panel>

      {d && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat label="Проведено мероприятий" value={d.held} hint={[d.upcoming ? `ещё впереди ${d.upcoming}` : "", d.cancelled.length ? `отменено ${d.cancelled.length}` : ""].filter(Boolean).join(" · ") || undefined} />
            <Stat label="Посещений резидентов" value={d.residentVisits} hint="сумма по всем мероприятиям" />
            <Stat label="Посещений гостей" value={d.guestVisits} hint="сумма по всем мероприятиям" />
            <Stat label="Пришли без записи" value={d.walkIns} hint="по факту, на входе" />
            <Stat label="Уникальных резидентов" value={d.uniqueResidents} hint="разных людей хотя бы раз" />
            <Stat label="Средняя — резиденты" value={d.avgResidents} hint={d.marked ? `посещений на мероприятие, по ${d.marked}` : "нет отмеченных"} />
            <Stat label="Средняя — все" value={d.avgAll} hint="резиденты + гости + без записи" />
            <Stat label="Конверсия в посещение" value={d.conversion} suffix="%" hint={d.registered ? `пришли ${d.cameRegistered} из ${d.registered} записавшихся` : "нет отметок"}
              tone={d.conversion !== null && d.conversion < 70 ? "warn" : undefined} />
          </div>

          {/* Охват клуба: какая доля резидентов вообще ходит. База — все в клубе,
              включая не зашедших в бот; без бывших и сотрудников */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat label="Охват клуба" value={d.coverage} suffix="%" hint={d.coverage === null ? "посещаемость не отмечена" : `${d.uniqueResidents} из ${d.residentsTotal} резидентов`}
              tone={d.coverage !== null && d.coverage < 50 ? "warn" : undefined} />
            <Stat label="Неактивные резиденты" value={d.coverage === null ? null : d.inactive} hint={d.coverage === null ? "посещаемость не отмечена" : "ни разу не пришли за период"} tone={d.coverage !== null && d.inactive > 0 ? "warn" : undefined} />
            <Stat label="Средняя активность" value={d.avgActivity} hint="посещений на пришедшего резидента" />
            <Stat label="Самое посещаемое" value={d.mostVisited ? d.mostVisited.total : null}
              hint={d.mostVisited ? `${d.mostVisited.title} · ${day(d.mostVisited.date)}` : "нет отмеченных"} />
            <Stat label="Изменение посещаемости" value={signed(d.visitsChange, "%")} tone={toneOf(d.visitsChange)}
              hint={!d.previous ? undefined
                : d.marked === 0 || d.previous.marked === 0 ? `нет отметок ${d.marked === 0 ? "в этом" : "в прошлом"} периоде`
                : `${d.totalVisits} против ${d.previous.totalVisits} за ${day(d.previous.from + "T12:00:00Z")}–${day(d.previous.to + "T12:00:00Z")}`} />
            <Stat label="Изменение охвата" value={signed(d.coverageChange, " п.п.")} tone={toneOf(d.coverageChange)}
              hint={d.previous?.coverage !== null && d.previous ? `было ${d.previous.coverage}%` : undefined} />
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <Panel title="Топ-5 активных резидентов" hint="Посещений за период">
              {d.topResidents.length === 0 ? <p className="text-[12px] text-[#a1a1a6]">Посещений не отмечено</p> : (
                <ol className="space-y-1.5">
                  {d.topResidents.map((r, i) => (
                    <li key={r.id} className="flex items-center gap-2.5 text-[12.5px]">
                      <span className="w-5 h-5 rounded-full bg-black/[0.06] text-[10.5px] font-semibold flex items-center justify-center shrink-0">{i + 1}</span>
                      <CardLink kind="user" id={r.id} className="flex-1 min-w-0 truncate text-left text-[#1d1d1f] hover:underline">{r.name}</CardLink>
                      <span className="tabular-nums font-medium">{r.visits}</span>
                    </li>
                  ))}
                </ol>
              )}
            </Panel>
            <Panel title="Самые востребованные форматы" hint="Категории мероприятий: пришло всего · мероприятий · в среднем на одно">
              {d.formats.length === 0 ? <p className="text-[12px] text-[#a1a1a6]">Посещений не отмечено</p> : (
                <HBars color={SERIES[2]} data={d.formats.map(f => ({ label: f.name, value: f.visits }))}
                  extra={p => { const f = d.formats.find(x => x.name === p.label); return f ? `${f.events} мер. · ~${f.avg}` : ""; }} />
              )}
            </Panel>
          </div>

          {d.coverage !== null && d.inactiveList.length > 0 && (
            <Panel title={`Не были ни разу — ${d.inactiveList.length}`} hint="Резиденты в клубе, которые за период не пришли ни на одно мероприятие: кандидаты на личное приглашение">
              <div className="flex flex-wrap gap-1.5">
                {d.inactiveList.map(r => (
                  <CardLink key={r.id} kind="user" id={r.id}
                    className="rounded-full border border-black/10 bg-white/80 px-2.5 py-1 text-[12px] text-[#3a3a3c] hover:bg-black/[0.04]">
                    {r.name}
                  </CardLink>
                ))}
              </div>
            </Panel>
          )}

          <Panel title="По мероприятиям" hint="Пришли / записались. Конверсия — по записавшимся резидентам и гостям, без пришедших без записи">
            <div className="overflow-x-auto -mx-4 px-4">
              <table className="w-full text-[12px] min-w-[720px]">
                <thead><tr className="text-[10.5px] uppercase tracking-wide text-[#86868b] text-left">
                  <th className="py-1.5 font-medium">Дата</th><th className="font-medium">Мероприятие</th>
                  <th className="font-medium text-right">Резиденты</th><th className="font-medium text-right">Гости</th>
                  <th className="font-medium text-right">Без записи</th><th className="font-medium text-right">Всего</th>
                  <th className="font-medium text-right">Конверсия</th>
                </tr></thead>
                <tbody>
                  {d.rows.map(r => (
                    <tr key={r.id} className="border-t border-black/[0.05]">
                      <td className="py-1.5 text-[#6e6e73] whitespace-nowrap">{day(r.date)}</td>
                      <td className="text-[#1d1d1f] max-w-[280px]">
                        <span className="truncate block">{r.title}</span>
                        {r.postponedFrom && <span className="text-[10.5px] text-amber-700">перенесено с {day(r.postponedFrom)}</span>}
                      </td>
                      <td className="text-right tabular-nums">{r.marked ? ratio(r.residentsCame, r.residentsRegistered) : <span className="text-[#a1a1a6]">не отм.</span>}</td>
                      <td className="text-right tabular-nums text-[#545458]">{r.marked ? (r.guestsRegistered || r.guestsCame ? ratio(r.guestsCame, r.guestsRegistered) : "—") : ""}</td>
                      <td className="text-right tabular-nums text-[#545458]">{r.walkIns || "—"}</td>
                      <td className="text-right tabular-nums font-medium">{r.marked ? r.total : "—"}</td>
                      <td className={cn("text-right tabular-nums", r.conversion !== null && r.conversion < 70 ? "text-amber-700" : "")}>{r.conversion !== null ? `${r.conversion}%` : "—"}</td>
                    </tr>
                  ))}
                  {d.rows.length === 0 && <tr><td colSpan={7} className="py-4 text-center text-[#a1a1a6]">За период мероприятий не было</td></tr>}
                </tbody>
                {d.rows.length > 0 && (
                  <tfoot><tr className="border-t border-black/15 font-medium">
                    <td className="py-1.5" colSpan={2}>Итого</td>
                    <td className="text-right tabular-nums">{d.residentVisits}</td>
                    <td className="text-right tabular-nums">{d.guestVisits}</td>
                    <td className="text-right tabular-nums">{d.walkIns}</td>
                    <td className="text-right tabular-nums">{d.totalVisits}</td>
                    <td className="text-right tabular-nums">{d.conversion !== null ? `${d.conversion}%` : "—"}</td>
                  </tr></tfoot>
                )}
              </table>
            </div>
          </Panel>

          <Panel title="Отмены и переносы" hint="Статус ставится в редактировании мероприятия">
            {d.cancelled.length === 0 && d.postponed.length === 0 ? (
              <p className="text-[12px] text-[#a1a1a6]">За период отмен и переносов не было</p>
            ) : (
              <ul className="space-y-1.5 text-[12px]">
                {d.cancelled.map(c => (
                  <li key={c.id} className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-red-50 text-red-600">отменено</span>
                    <span className="text-[#6e6e73] tabular-nums">{dayTime(c.date)}</span>
                    <span className="text-[#1d1d1f]">{c.title}</span>
                    {c.note && <span className="text-[#6e6e73]">— {c.note}</span>}
                  </li>
                ))}
                {d.postponed.map(p => (
                  <li key={p.id} className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700">перенесено</span>
                    <span className="text-[#6e6e73] tabular-nums">{p.from ? `${dayTime(p.from)} → ` : ""}{dayTime(p.to)}</span>
                    <span className="text-[#1d1d1f]">{p.title}</span>
                    {p.note && <span className="text-[#6e6e73]">— {p.note}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
