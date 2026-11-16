"use client";

import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";

export function useExportSelection<T>(scope: string, rows: T[], keyOf: (row: T) => string, amountOf: (row: T) => number) {
  const [selection, setSelection] = useState<{ scope: string; amounts: Map<string, number> }>({ scope, amounts: new Map() });
  const amounts = selection.scope === scope ? selection.amounts : new Map<string, number>();
  const update = (fn: (next: Map<string, number>) => void) => setSelection(current => {
    const next = new Map(current.scope === scope ? current.amounts : []); fn(next); return { scope, amounts: next };
  });
  const currentAmounts = new Map(rows.map(row => [keyOf(row), amountOf(row)]));
  const all = rows.length > 0 && rows.every(row => amounts.has(keyOf(row)));
  return {
    ids: [...amounts.keys()], count: amounts.size, amount: [...amounts.entries()].reduce((sum, [key, value]) => sum + (currentAmounts.get(key) ?? value), 0),
    has: (row: T) => amounts.has(keyOf(row)),
    all, some: rows.some(row => amounts.has(keyOf(row))),
    toggle: (row: T) => update(next => { const key = keyOf(row); if (!next.delete(key)) next.set(key, amountOf(row)); }),
    togglePage: () => update(next => { for (const row of rows) { if (all) next.delete(keyOf(row)); else next.set(keyOf(row), amountOf(row)); } }),
    clear: () => setSelection({ scope, amounts: new Map() }),
  };
}

export function ExportCheckbox({ checked, mixed = false, onChange, label, disabled = false }: { checked: boolean; mixed?: boolean; onChange: () => void; label: string; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = mixed && !checked; }, [mixed, checked]);
  return <input ref={ref} type="checkbox" checked={checked} disabled={disabled} onChange={onChange} aria-label={label} className="h-4 w-4 shrink-0 accent-[#111] cursor-pointer" />;
}

export function ExportToolbar({ count, amount, total, onSelected, onAll, onClear, busy = false }: { count: number; amount: string; total: number; onSelected: () => void; onAll: () => void; onClear: () => void; busy?: boolean }) {
  const style = "inline-flex items-center gap-1.5 rounded-lg border border-black/10 bg-white/80 px-3 py-2 text-[12px] hover:bg-white disabled:opacity-40";
  return <div className="flex flex-wrap items-center gap-2 py-2">
    <span className="mr-auto text-[12px] text-[#4a4a4f]">Выбрано: <b>{count}</b> · Сумма: <b>{amount}</b></span>
    {count > 0 && <button type="button" className="text-[11px] underline text-[#636366]" onClick={onClear}>Снять выбор</button>}
    <button type="button" className={style} disabled={!count || busy} onClick={onSelected}><Download className="h-3.5 w-3.5" />Excel: выбранные ({count})</button>
    <button type="button" className={style} disabled={!total || busy} onClick={onAll}><Download className="h-3.5 w-3.5" />Excel: весь список ({total})</button>
  </div>;
}
