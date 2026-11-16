"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Stat, Bars, Panel, SERIES } from "@/components/admin/charts";
import { cn } from "@/lib/utils";

interface Row {
  id: string | null; name: string; open: number; overdue: number; urgent: number; done: number; onTime: number; late: number;
  pctDone: number | null; pctOnTime: number | null; avgHours: number | null; lastDoneAt: string | null;
}
interface Data {
  days: number; rows: Row[]; byDay: Array<{ label: string; value: number }>;
  recent: Array<{ id: string; title: string; kind: string; doneAt: string; dueAt: string | null; assignee: string; doneBy: string; late: boolean }>;
  totals: { open: number; overdue: number; done: number; onTime: number; urgent: number; pctDone: number | null; pctOnTime: number | null };
}

const when = (iso: string) => new Date(iso).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });
const duration = (h: number | null) => h === null ? "—" : h < 24 ? `${h} ч` : `${Math.round(h / 24)} дн.`;

/** Процент полоской: зелёный — хорошо, жёлтый — так себе, красный — плохо */
function Pct({ v }: { v: number | null }) {
  if (v === null) return <span className="text-[#a1a1a6]">—</span>;
  const tone = v >= 80 ? "bg-emerald-500" : v >= 50 ? "bg-amber-400" : "bg-red-500";
  return (
    <div className="flex items-center gap-2 min-w-[90px]">
      <div className="h-1.5 flex-1 rounded-full bg-black/[0.06] overflow-hidden"><div className={cn("h-full rounded-full", tone)} style={{ width: `${v}%` }} /></div>
      <span className="tabular-nums text-[12px] w-9 text-right">{v}%</span>
    </div>
  );
}

/**
 * Статистика задач команды: кто сколько сделал, сколько в срок, что висит
 * и просрочено, и лента — кто что и когда закрыл. Видит супер-админ
 */
export function TaskStats({ onOpen, onPickPerson }: { onOpen: (id: string) => void; onPickPerson: (id: string | null) => void }) {
  const [days, setDays] = useState(30);
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`/api/tasks/stats?days=${days}`, { signal: ctrl.signal })
      .then(async r => { if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `HTTP ${r.status}`); return r.json(); })
      .then(data => { setD(data); setError(""); })
      .catch(e => { if (e.name !== "AbortError") setError(e.message); });
    return () => ctrl.abort();
  }, [days]);

  if (error) return <p className="rounded-xl bg-red-50 px-3 py-2 text-[12.5px] text-red-700">{error}</p>;
  if (!d) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-[#86868b]" /></div>;
  const t = d.totals;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <span className="text-[12px] text-[#6e6e73]">Период</span>
        <div className="flex rounded-lg border border-black/10 bg-white/70 p-0.5">
          {[7, 30, 90, 365].map(n => (
            <button key={n} onClick={() => setDays(n)} className={cn("px-2.5 h-7 rounded-md text-[12px]", days === n ? "bg-[#111] text-white" : "text-[#545458] hover:text-[#111]")}>
              {n === 365 ? "год" : `${n} дн.`}
            </button>
          ))}
        </div>
        <span className="text-[11.5px] text-[#86868b]">выполненные — за период, открытые и просроченные — на сейчас</span>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Stat label="Выполнено" value={t.done} tone="good" hint={`за ${d.days} дн.`} />
        <Stat label="Процент выполнения" value={t.pctDone} suffix="%" hint="выполнено из выполненных и открытых" />
        <Stat label="В срок" value={t.pctOnTime} suffix="%" hint={`${t.onTime} из ${t.done} выполненных`} />
        <Stat label="Открыто" value={t.open} hint={t.urgent ? `${t.urgent} срочных` : undefined} />
        <Stat label="Просрочено" value={t.overdue} tone={t.overdue ? "bad" : undefined} />
      </div>

      <Panel title="По сотрудникам" hint="Нажмите на имя — откроется доска с его задачами">
        <div className="overflow-x-auto -mx-4 px-4">
          <table className="w-full text-[12.5px] min-w-[760px]">
            <thead><tr className="text-[10.5px] uppercase tracking-wide text-[#86868b] text-left">
              <th className="py-1.5 font-medium">Сотрудник</th>
              <th className="font-medium text-right">Выполнено</th>
              <th className="font-medium pl-4">Процент выполнения</th>
              <th className="font-medium pl-4">В срок</th>
              <th className="font-medium text-right">Открыто</th>
              <th className="font-medium text-right">Просрочено</th>
              <th className="font-medium text-right">Среднее время</th>
              <th className="font-medium text-right">Последнее</th>
            </tr></thead>
            <tbody>
              {d.rows.map(r => (
                <tr key={r.id ?? "none"} className="border-t border-black/[0.05]">
                  <td className="py-2"><button onClick={() => onPickPerson(r.id)} className="text-[#111] font-medium hover:underline text-left">{r.name}</button></td>
                  <td className="text-right tabular-nums">{r.done}{r.late ? <span className="text-[11px] text-amber-700"> · {r.late} с опозд.</span> : null}</td>
                  <td className="pl-4"><Pct v={r.pctDone} /></td>
                  <td className="pl-4"><Pct v={r.pctOnTime} /></td>
                  <td className="text-right tabular-nums">{r.open}{r.urgent ? <span className="text-[11px] text-red-600"> · {r.urgent} срочн.</span> : null}</td>
                  <td className={cn("text-right tabular-nums", r.overdue ? "text-red-600 font-medium" : "text-[#86868b]")}>{r.overdue}</td>
                  <td className="text-right tabular-nums text-[#545458]">{duration(r.avgHours)}</td>
                  <td className="text-right text-[#6e6e73] whitespace-nowrap">{r.lastDoneAt ? when(r.lastDoneAt) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <div className="grid lg:grid-cols-2 gap-4">
        <Panel title="Выполнено по дням" hint={`Последние ${d.byDay.length} дн., по Москве`}>
          <Bars series={[{ name: "Выполнено", data: d.byDay, color: SERIES[2] }]} height={120} />
        </Panel>
        <Panel title="Кто что и когда выполнил" hint="Последние 40 за период">
          {d.recent.length === 0 ? <p className="text-[12px] text-[#a1a1a6]">За период ничего не выполнено</p> : (
            <ul className="space-y-1.5 max-h-[320px] overflow-y-auto">
              {d.recent.map(r => (
                <li key={r.id} className="flex gap-3 text-[12.5px]">
                  <span className="text-[#86868b] whitespace-nowrap tabular-nums w-[92px] shrink-0">{when(r.doneAt)}</span>
                  <div className="min-w-0 flex-1">
                    <button onClick={() => onOpen(r.id)} className="block max-w-full truncate text-left text-[#111] hover:underline">{r.title}</button>
                    <p className="text-[11px] text-[#6e6e73]">
                      {r.assignee}{r.doneBy && r.doneBy !== r.assignee ? ` · отметил ${r.doneBy}` : !r.doneBy ? " · отметила система" : ""}
                      {r.late && <span className="ml-1.5 rounded bg-amber-50 px-1 text-[10.5px] text-amber-700">с опозданием</span>}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
