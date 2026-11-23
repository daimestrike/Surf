"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Search, X, Check } from "lucide-react";
import { Floating } from "@/components/ui/floating";

/**
 * Выбор резидента с поиском.
 *
 * Выпадающий список на девяносто человек не листается: имя приходится искать
 * глазами. Здесь печатаешь — список сужается по имени, нику, телефону
 * и направлению. Один компонент на все места, где нужно выбрать человека:
 * пара в Квантум Кофе, состав группы, участники мероприятия.
 */

export interface PickableResident {
  id: string;
  firstName: string;
  lastName: string | null;
  username: string | null;
  phone: string | null;
  bizField: string | null;
  /** Подсказка справа от имени — «не в нетворкинге», «уже в группе» */
  hint?: string;
  /** Показываем, но выбрать нельзя — с объяснением в hint */
  disabled?: boolean;
}

export function residentName(r: { firstName: string; lastName: string | null }) {
  return `${r.firstName}${r.lastName ? " " + r.lastName : ""}`;
}

/** Совпадение по любому из полей, без учёта регистра и порядка слов */
function matches(r: PickableResident, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = [
    residentName(r), r.username ?? "", r.phone ?? "", r.bizField ?? "",
  ].join(" ").toLowerCase();
  return words.every(w => hay.includes(w));
}

export function ResidentPicker({
  residents, value, onChange, placeholder = "Имя, ник, телефон или направление…", exclude = [], autoFocus,
}: {
  residents: PickableResident[];
  /** id выбранного или пусто */
  value: string;
  onChange: (id: string, resident: PickableResident | null) => void;
  placeholder?: string;
  /** Кого не показывать — например, уже выбранного в соседнем поле */
  exclude?: string[];
  autoFocus?: boolean;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  const selected = residents.find(r => r.id === value) ?? null;

  const list = useMemo(() => {
    const ex = new Set(exclude);
    return residents.filter(r => !ex.has(r.id) && matches(r, q)).slice(0, 30);
  }, [residents, q, exclude]);

  // Клик мимо — закрыть
  useEffect(() => {
    // Список вынесен из поля наверх, поэтому клик по нему — тоже «не мимо»
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !pop.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);


  const pick = (r: PickableResident) => {
    if (r.disabled) return;
    onChange(r.id, r);
    setQ("");
    setOpen(false);
  };

  const clear = () => { onChange("", null); setQ(""); };

  // Выбранный показываем плашкой, а не оставляем текст в поле:
  // так видно, что выбор состоялся, и его легко снять
  if (selected) {
    return (
      <div className="flex items-center gap-2 h-9 rounded-xl border border-black/10 bg-white px-3">
        <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
        <span className="flex-1 min-w-0 truncate text-[13px] text-[#111]">
          {residentName(selected)}
          {selected.bizField && <span className="text-[#6e6e73]"> · {selected.bizField}</span>}
        </span>
        <button type="button" onClick={clear} className="w-6 h-6 flex items-center justify-center rounded-md hover:bg-black/[0.06] shrink-0" title="Убрать">
          <X className="h-3.5 w-3.5 text-[#6e6e73]" />
        </button>
      </div>
    );
  }

  return (
    <div ref={box} className="relative">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#86868b] pointer-events-none" />
        <input
          value={q}
          autoFocus={autoFocus}
          onChange={e => { setQ(e.target.value); setCursor(0); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={e => {
            if (!open) return;
            if (e.key === "ArrowDown") { e.preventDefault(); setCursor(c => Math.min(c + 1, list.length - 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setCursor(c => Math.max(c - 1, 0)); }
            if (e.key === "Enter" && list[cursor]) { e.preventDefault(); pick(list[cursor]); }
            if (e.key === "Escape") setOpen(false);
          }}
          placeholder={placeholder}
          className="h-9 w-full rounded-xl border border-black/10 bg-white/80 pl-8 pr-3 text-[13px] text-[#111] placeholder:text-[#86868b] focus:outline-none focus:ring-2 focus:ring-black/12"
        />
      </div>

      {open && (
        <Floating anchor={box} floatRef={pop} maxHeight={256} gap={4}
          className="rounded-xl border border-black/[0.08] bg-white shadow-[0_8px_30px_rgba(0,0,0,0.12)]">
          {list.length === 0 ? (
            <p className="px-3 py-3 text-[12px] text-[#86868b] text-center">Никого не нашлось</p>
          ) : list.map((r, i) => (
            <button
              key={r.id}
              type="button"
              disabled={r.disabled}
              onMouseEnter={() => setCursor(i)}
              onClick={() => pick(r)}
              className={`w-full text-left px-3 py-2 flex items-center gap-2 text-[13px] ${
                r.disabled ? "text-[#a1a1a6] cursor-default" : i === cursor ? "bg-black/[0.05] text-[#111]" : "text-[#111]"
              }`}
            >
              <span className="flex-1 min-w-0">
                <span className="block truncate">{residentName(r)}</span>
                <span className="block truncate text-[11px] text-[#6e6e73]">
                  {[r.username && `@${r.username}`, r.phone, r.bizField].filter(Boolean).join(" · ") || "без контактов"}
                </span>
              </span>
              {r.hint && <span className="text-[11px] text-[#86868b] shrink-0">{r.hint}</span>}
            </button>
          ))}
          {residents.length > 30 && list.length === 30 && (
            <p className="px-3 py-1.5 text-[11px] text-[#a1a1a6] border-t border-black/[0.05]">Показаны первые 30 — уточните запрос</p>
          )}
        </Floating>
      )}
    </div>
  );
}
