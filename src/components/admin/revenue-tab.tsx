"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useIsSuperAdmin } from "@/components/admin/role-context";
import Link from "next/link";
import { Loader2, Search, Pencil, ExternalLink, RotateCcw } from "lucide-react";
import { Stat, Bars, Panel, SERIES } from "@/components/admin/charts";
import { CardLink } from "@/components/admin/pipeline/card-provider";
import { ExportCheckbox, ExportToolbar, useExportSelection } from "./export-selection";
import { cn } from "@/lib/utils";
import { notify } from "@/components/ui/feedback";

type Source = "membership" | "events" | "mastermind" | "invoices";
type Edit =
  | { kind: "membership"; id: string; userId: string }
  | { kind: "registration"; id: string }
  | { kind: "guest"; id: string }
  | { kind: "link"; href: string; label: string };

interface Entry {
  key: string; source: Source; date: string; amount: number; listAmount: number | null;
  who: string; userId: string | null; title: string; note: string; edit: Edit;
}
interface Receivables { issued: number; paid: number; debt: number; count: number; unpaidCount: number }
interface Data {
  months: string[];
  entries: Entry[];
  byMonth: Array<Record<string, number | string>>;
  totals: Record<Source, number>;
  total: number;
  receivables: { mastermind: Receivables; invoices: Receivables };
}

const SOURCES: Array<{ key: Source; label: string; color: string }> = [
  { key: "membership", label: "Членство", color: SERIES[0] },
  { key: "events", label: "Мероприятия", color: SERIES[3] },
  { key: "mastermind", label: "Мастермайнды", color: SERIES[2] },
  { key: "invoices", label: "Прочие счета", color: SERIES[1] },
];

const rub = (n: number) => `${n.toLocaleString("ru-RU")} ₽`;
const MONTHS = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const monthLabel = (k: string) => `${MONTHS[+k.slice(5, 7) - 1]} ${k.slice(2, 4)}`;
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit", timeZone: "Europe/Moscow" });
const monthOf = (iso: string) => {
  const d = new Date(new Date(iso).toLocaleString("en-US", { timeZone: "Europe/Moscow" }));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

/**
 * Выручка развёрнуто: все поступления одной лентой.
 *
 * Сводка сверху — сумма строк ленты снизу, а не отдельная «отчётная» цифра:
 * если где-то ошибка, её видно по конкретной строке, и исправляется сама
 * запись. Членство и оплата участника мероприятия правятся прямо здесь;
 * журналы мастермайндов и счетов — в своих разделах (ссылка в строке), там
 * правка задним числом сломала бы сверку с банком и 1С.
 */
/** query — период в виде строки запроса: "months=6" или "from=…&to=…" */
export function RevenueTab({ query }: { query: string }) {
  // Счета — раздел супер-админа; у того, кому открыли только аналитику, ссылки нет
  const superAdmin = useIsSuperAdmin();
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [source, setSource] = useState<Source | "all">("all");
  const [month, setMonth] = useState("all");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState("");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    const r = await fetch(`/api/analytics/revenue?${query}`);
    if (r.ok) { setD(await r.json()); setError(""); }
    else setError("Не удалось загрузить выручку");
  }, [query]);

  useEffect(() => {
    const c = new AbortController();
    fetch(`/api/analytics/revenue?${query}`, { signal: c.signal })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error("Не удалось загрузить выручку"))))
      .then(data => { if (!c.signal.aborted) { setD(data); setError(""); } })
      .catch(e => { if (!c.signal.aborted && e.name !== "AbortError") setError(e.message); });
    return () => c.abort();
  }, [query]);

  const rows = useMemo(() => {
    if (!d) return [];
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return d.entries.filter(e =>
      (source === "all" || e.source === source) &&
      (month === "all" || monthOf(e.date) === month) &&
      words.every(w => `${e.who} ${e.title} ${e.note}`.toLowerCase().includes(w))
    );
  }, [d, source, month, q]);

  const selection = useExportSelection(`${query}:${source}:${month}:${q}`, rows, row => row.key, row => row.amount);
  const [exportError, setExportError] = useState("");
  const rowsTotal = rows.reduce((s, e) => s + e.amount, 0);

  const save = async (e: Entry) => {
    const value = draft.trim() === "" ? null : Math.round(Number(draft.replace(/\s/g, "").replace(",", ".")));
    if (value !== null && (!Number.isFinite(value) || value < 0)) { notify("Сумма — целое число рублей, не меньше нуля"); return; }
    setBusy(e.key);
    const res = e.edit.kind === "membership"
      ? await fetch(`/api/users/${e.edit.userId}/membership/${e.edit.id}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amount: value ?? 0 }),
        })
      : await fetch("/api/analytics/revenue", {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: e.edit.kind, id: (e.edit as { id: string }).id, amount: value }),
        });
    setBusy("");
    if (!res.ok) { const j = await res.json().catch(() => ({})); notify(j.error ?? "Не удалось сохранить"); return; }
    setEditing("");
    await load();
  };

  const exportExcel = async (selectedOnly: boolean) => {
    try {
      setExportError("");
      const entries = selectedOnly ? rows.filter(row => selection.has(row)) : rows;
      const { downloadFinancialExcel } = await import("@/lib/financial-export");
      downloadFinancialExcel({ title: "Все учётные поступления", note: `${selectedOnly ? "Выбранные записи" : "Весь отфильтрованный список"} · ${entries.length} строк · ${d?.months[0] ?? ""} — ${d?.months.at(-1) ?? ""}`,
        columns: ["Дата по МСК", "Источник", "Плательщик", "За что", "Примечание", "Сумма, ₽"],
        rows: entries.map(e => [fmtDate(e.date), SOURCES.find(s => s.key === e.source)?.label ?? e.source, e.who, e.title, e.note, e.amount]), amounts: [5],
      }, `поступления_${selectedOnly ? "выбранные" : "все"}`);
    } catch { setExportError("Не удалось создать Excel-файл. Повторите выгрузку."); }
  };

  if (error) return <p className="text-[13px] text-red-600 py-10 text-center">{error}</p>;
  if (!d) return <div className="flex justify-center py-20"><Loader2 className="h-6 w-6 animate-spin text-[#86868b]" /></div>;

  const series = SOURCES.map(s => ({
    name: s.label, color: s.color,
    data: d.byMonth.map(m => ({ label: monthLabel(String(m.key)), value: Number(m[s.key]) || 0 })),
  }));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Stat label="Выручка за период" value={rub(d.total)} hint={`${d.entries.length} поступлений`} />
        {SOURCES.map(s => (
          <button key={s.key} onClick={() => setSource(source === s.key ? "all" : s.key)} className="text-left">
            <div className={cn("rounded-[inherit] transition-shadow", source === s.key && "ring-2 ring-[#111] rounded-2xl")}>
              <Stat label={s.label} value={rub(d.totals[s.key] ?? 0)} hint={d.total ? `${Math.round(((d.totals[s.key] ?? 0) / d.total) * 100)}% выручки` : undefined} />
            </div>
          </button>
        ))}
      </div>

      <div className="grid lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2">
          <Panel title="По месяцам" hint="Поступления по источникам, ₽">
            <Bars series={series} unit=" ₽" />
          </Panel>
        </div>
        <Panel title="Дебиторка" hint="Выставлено и не оплачено — за всё время">
          <div className="space-y-3">
            {([["Счета", d.receivables.invoices, "/finance"], ["Мастермайнды", d.receivables.mastermind, "/mastermind"]] as const).map(([label, r, href]) => (
              <div key={label} className="rounded-xl bg-black/[0.03] px-3 py-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-[12px] font-medium text-[#1d1d1f]">{label}</p>
                  {(superAdmin || href !== "/finance") && <Link href={href} className="text-[11px] text-[#6e6e73] hover:text-[#111] inline-flex items-center gap-0.5">открыть<ExternalLink className="h-3 w-3" /></Link>}
                </div>
                <div className="mt-1 grid grid-cols-3 gap-2 text-[11px]">
                  <div><p className="text-[#6e6e73]">выставлено</p><p className="tabular-nums text-[#1d1d1f]">{rub(r.issued)}</p></div>
                  <div><p className="text-[#6e6e73]">оплачено</p><p className="tabular-nums text-emerald-700">{rub(r.paid)}</p></div>
                  <div><p className="text-[#6e6e73]">долг</p><p className={cn("tabular-nums", r.debt > 0 ? "text-red-600 font-medium" : "text-[#1d1d1f]")}>{rub(r.debt)}</p></div>
                </div>
                {r.unpaidCount > 0 && <p className="mt-1 text-[11px] text-[#6e6e73]">не оплачено счетов: {r.unpaidCount} из {r.count}</p>}
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <Panel
        title="Все поступления"
        hint="Наведите на сумму, чтобы исправить. Итог сверху пересчитается сам"

      >
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <div className="flex flex-wrap gap-1">
            {[{ key: "all" as const, label: "Все" }, ...SOURCES].map(s => (
              <button key={s.key} onClick={() => setSource(s.key)}
                className={cn("h-7 px-2.5 rounded-full text-[12px] border transition-colors",
                  source === s.key ? "bg-[#111] text-white border-[#111]" : "border-black/10 text-[#545458] hover:bg-black/[0.04]")}>
                {s.label}
              </button>
            ))}
          </div>
          <select value={month} onChange={e => setMonth(e.target.value)} aria-label="Месяц"
            className="h-7 rounded-lg border border-black/10 bg-white/80 px-2 text-[12px]">
            <option value="all">Весь период</option>
            {[...d.months].reverse().map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </select>
          <div className="relative flex-1 min-w-[180px]">
            <Search className="h-3.5 w-3.5 text-[#86868b] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Плательщик, мероприятие, примечание"
              className="h-7 w-full rounded-lg border border-black/10 bg-white/80 pl-8 pr-2 text-[12px] focus:outline-none focus:ring-2 focus:ring-black/10" />
          </div>
        </div>

        <ExportToolbar count={selection.count} amount={rub(selection.amount)} total={rows.length} onSelected={() => exportExcel(true)} onAll={() => exportExcel(false)} onClear={selection.clear} />
        <p className="text-[11px] text-[#636366] mb-2">Галочки выбирают записи для выгрузки. «Весь список» учитывает текущие фильтры.</p>
        {exportError && <p role="alert" className="text-[12px] text-red-600">{exportError}</p>}
        {(() => {
          const missing = d.entries.filter(e => e.note.includes("впишите")).length;
          return missing > 0 ? (
            <p className="mb-2 rounded-lg bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
              {missing} {missing === 1 ? "участие" : "участий"} в платных мероприятиях без цены — в выручку они идут нулём. Впишите фактическую сумму в строке или укажите цену в карточке мероприятия.
            </p>
          ) : null;
        })()}
        {rows.length === 0 ? <p className="text-[12px] text-[#a1a1a6] py-6 text-center">Поступлений нет</p> : (
          <div className="overflow-x-auto -mx-1">
            <table className="w-full text-[12px] min-w-[720px]">
              <thead>
                <tr className="text-[11px] uppercase tracking-wide text-[#86868b] text-left">
                  <th className="px-1 w-8"><ExportCheckbox checked={selection.all} mixed={selection.some} onChange={selection.togglePage} label="Выбрать все поступления списка" /></th>
                  <th className="font-medium px-1 py-1.5 w-[72px]">Дата</th>
                  <th className="font-medium px-1 py-1.5 w-[110px]">Источник</th>
                  <th className="font-medium px-1 py-1.5">Плательщик</th>
                  <th className="font-medium px-1 py-1.5">За что</th>
                  <th className="font-medium px-1 py-1.5 text-right w-[150px]">Сумма</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.04]">
                {rows.map(e => {
                  const src = SOURCES.find(s => s.key === e.source)!;
                  // Править суммы — только супер-админу; кому открыли аналитику, тот смотрит
                  const editable = superAdmin && e.edit.kind !== "link";
                  const linkHref = e.edit.kind === "link" ? (e.edit as { href: string }).href : null;
                  const showLink = !!linkHref && (superAdmin || !linkHref.startsWith("/finance"));
                  return (
                    <tr key={e.key} className="group align-top">
                      <td className="px-1 py-2"><ExportCheckbox checked={selection.has(e)} onChange={() => selection.toggle(e)} label={`Выбрать для Excel: ${e.who} · ${e.title}`} /></td>
                      <td className="px-1 py-1.5 text-[#6e6e73] tabular-nums whitespace-nowrap">{fmtDate(e.date)}</td>
                      <td className="px-1 py-1.5 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 text-[#3a3a3c]"><span className="w-2 h-2 rounded-full" style={{ background: src.color }} />{src.label}</span>
                      </td>
                      <td className="px-1 py-1.5">
                        {e.userId
                          ? <CardLink kind="user" id={e.userId} className="text-[#1d1d1f] hover:underline text-left">{e.who || "—"}</CardLink>
                          : <span className="text-[#1d1d1f]">{e.who || "—"}</span>}
                      </td>
                      <td className="px-1 py-1.5 text-[#3a3a3c]">
                        <span className="break-words">{e.title}</span>
                        {e.note && <span className={cn("block text-[11px] break-words", e.note.includes("впишите") ? "text-amber-700" : "text-[#86868b]")}>{e.note}</span>}
                      </td>
                      <td className="px-1 py-1.5 text-right whitespace-nowrap">
                        {editing === e.key ? (
                          <span className="inline-flex items-center gap-1">
                            <input autoFocus value={draft} onChange={ev => setDraft(ev.target.value)} inputMode="numeric"
                              onKeyDown={ev => { if (ev.key === "Enter") save(e); if (ev.key === "Escape") setEditing(""); }}
                              placeholder={e.edit.kind === "membership" ? "0" : "цена события"}
                              className="h-7 w-[96px] rounded-lg border border-black/15 bg-white px-2 text-right text-[12px] tabular-nums focus:outline-none focus:ring-2 focus:ring-black/10" />
                            <button onClick={() => save(e)} disabled={busy === e.key} className="h-7 px-2 rounded-lg bg-[#111] text-white text-[11px] disabled:opacity-50">ОК</button>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 justify-end">
                            {e.listAmount !== null && (
                              <span className="text-[11px] text-[#86868b] line-through tabular-nums" title="Цена мероприятия — до правки">{rub(e.listAmount)}</span>
                            )}
                            <span className={cn("tabular-nums font-medium", e.amount < 0 ? "text-red-600" : "text-[#1d1d1f]")}>{rub(e.amount)}</span>
                            {editable ? (
                              <button onClick={() => { setEditing(e.key); setDraft(String(e.amount)); }} title="Исправить сумму"
                                className="w-6 h-6 rounded-md flex items-center justify-center text-[#a1a1a6] hover:text-[#111] hover:bg-black/[0.05] opacity-0 group-hover:opacity-100 focus:opacity-100">
                                <Pencil className="h-3 w-3" />
                              </button>
                            ) : showLink && (
                              <Link href={linkHref!} title={(e.edit as { label: string }).label}
                                className="w-6 h-6 rounded-md flex items-center justify-center text-[#a1a1a6] hover:text-[#111] hover:bg-black/[0.05] opacity-0 group-hover:opacity-100 focus:opacity-100">
                                <ExternalLink className="h-3 w-3" />
                              </Link>
                            )}
                            {e.listAmount !== null && editable && e.edit.kind !== "membership" && (
                              <button onClick={() => { setDraft(""); setEditing(e.key); }} title="Вернуть цену мероприятия"
                                className="w-6 h-6 rounded-md flex items-center justify-center text-[#a1a1a6] hover:text-[#111] hover:bg-black/[0.05] opacity-0 group-hover:opacity-100">
                                <RotateCcw className="h-3 w-3" />
                              </button>
                            )}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-black/[0.08]">
                  <td colSpan={5} className="px-1 py-2 text-[12px] text-[#6e6e73]">
                    {rows.length === d.entries.length ? `Всего записей: ${rows.length}` : `Показано ${rows.length} из ${d.entries.length}`}
                  </td>
                  <td className="px-1 py-2 text-right tabular-nums font-semibold text-[#1d1d1f]">{rub(rowsTotal)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
