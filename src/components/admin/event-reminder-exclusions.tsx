"use client";

import { useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { residentName } from "@/components/admin/resident-picker";

interface Row {
  id: string; firstName: string; lastName: string | null;
  username: string | null; phone: string | null; bizField: string | null;
  eventRemindersOff: boolean;
}

/** Совпадение по имени, нику, телефону и направлению — как в выборе резидента */
function matches(r: Row, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [residentName(r), r.username ?? "", r.phone ?? "", r.bizField ?? ""].join(" ").toLowerCase();
  return words.every(w => hay.includes(w));
}

/**
 * Кому напоминать о мероприятиях — по каждому резиденту отдельно.
 *
 * Общий выключатель есть в «Автоматике», но бывает, что один человек просил не
 * писать ему, — ради него отключать напоминания всем незачем. Список с поиском:
 * на девяносто человек листать глазами нельзя. Выключенные — сверху.
 */
export function EventReminderExclusions({ enabled }: { enabled: boolean }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [q, setQ] = useState("");
  const [onlyOff, setOnlyOff] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const c = new AbortController();
    fetch("/api/users/event-reminders", { signal: c.signal })
      .then(async r => { if (!r.ok) throw new Error("Не удалось загрузить резидентов"); return r.json(); })
      .then(d => { if (!c.signal.aborted) setRows(d); })
      .catch(e => { if (!c.signal.aborted && e.name !== "AbortError") setError(e.message); });
    return () => c.abort();
  }, []);

  const toggle = async (row: Row, remind: boolean) => {
    setBusyId(row.id); setError("");
    try {
      const r = await fetch("/api/users/event-reminders", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: row.id, off: !remind }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error ?? "Не удалось сохранить");
      setRows(list => (list ?? []).map(x => (x.id === row.id ? { ...x, eventRemindersOff: d.eventRemindersOff } : x)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка сохранения");
    } finally {
      setBusyId("");
    }
  };

  const offCount = rows?.filter(r => r.eventRemindersOff).length ?? 0;
  const visible = useMemo(
    () => (rows ?? []).filter(r => matches(r, q) && (!onlyOff || r.eventRemindersOff)),
    [rows, q, onlyOff]
  );

  return (
    <div className={`pl-8 space-y-2 ${enabled ? "" : "opacity-50"}`}>
      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="h-3.5 w-3.5 text-[#aeaeb2] absolute left-2.5 top-1/2 -translate-y-1/2" />
          <Input
            value={q} onChange={e => setQ(e.target.value)}
            placeholder="Найти резидента: имя, @ник, телефон, сфера"
            className="h-8 pl-8 pr-7 text-[12.5px]"
          />
          {q && (
            <button type="button" onClick={() => setQ("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-[#aeaeb2] hover:text-[#111]">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => setOnlyOff(v => !v)}
          className={`text-[11.5px] rounded-full px-2.5 py-1 border transition-colors ${onlyOff ? "bg-[#111] text-white border-[#111]" : "border-black/10 text-[#6e6e73] hover:bg-black/[0.04]"}`}
        >
          Выключено: {offCount}
        </button>
      </div>

      {!rows && !error && <p className="text-[11.5px] text-[#aeaeb2]">Загрузка…</p>}
      {error && <p className="text-[11.5px] text-red-600">{error}</p>}

      {rows && (
        <div className="max-h-[320px] overflow-y-auto rounded-xl border border-black/[0.07] divide-y divide-black/[0.05]">
          {visible.length === 0 && (
            <p className="px-3 py-3 text-[11.5px] text-[#aeaeb2]">{onlyOff ? "Никому не выключено" : "Никого не нашли"}</p>
          )}
          {visible.map(r => (
            <div key={r.id} className={`flex items-center justify-between gap-3 px-3 py-2 ${r.eventRemindersOff ? "bg-amber-50/60" : ""}`}>
              <div className="min-w-0">
                <p className="text-[12.5px] text-[#111] truncate">
                  {residentName(r)}
                  {r.username && <span className="text-[#8e8e93]"> @{r.username}</span>}
                </p>
                {r.bizField && <p className="text-[11px] text-[#8e8e93] truncate">{r.bizField}</p>}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-[11px] text-[#8e8e93] hidden sm:block">{r.eventRemindersOff ? "не напоминать" : "напоминать"}</span>
                <Switch
                  checked={!r.eventRemindersOff}
                  disabled={busyId === r.id}
                  onChange={v => toggle(r, v)}
                  label={`Напоминать ${residentName(r)}`}
                />
              </div>
            </div>
          ))}
        </div>
      )}
      <p className="text-[11px] text-[#aeaeb2]">Выключатель у конкретного человека действует независимо от общего: включите общий обратно — его настройка сохранится.</p>
    </div>
  );
}
