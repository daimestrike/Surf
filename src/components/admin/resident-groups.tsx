"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";
import { GROUP_KINDS, reasonOf } from "@/components/admin/pipeline/types";

export interface ResidentGroup { id: string; name: string; kind?: string; isActive?: boolean }

/**
 * Один выбор нескольких групп для списка, полной карточки и воронки.
 *
 * `compact` — для карточки резидента: там это одно поле в ряду с «Ответственный»
 * и «Этап», и развёрнутый список на полтора десятка групп ломал бы ряд. Поле
 * показывает выбранное, список раскрывается по клику.
 */
export function ResidentGroups({ userId, groups, selected, onChanged, compact = false }: {
  userId: string;
  groups: ResidentGroup[];
  selected: ResidentGroup[];
  onChanged: () => void | Promise<void>;
  compact?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const selectedIds = new Set(selected.map(g => g.id));
  // Выключенные группы тоже можно покинуть, если в них осталось членство.
  const options = [...groups, ...selected.filter(g => !groups.some(option => option.id === g.id))]
    .filter(g => g.isActive !== false || selectedIds.has(g.id));

  const change = async (groupId: string, checked: boolean) => {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/club-groups/members", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, groupId, action: checked ? "add" : "remove" }),
      });
      if (!response.ok) { setError(await reasonOf(response)); return; }
      await onChanged();
    } catch {
      setError("Не удалось обновить группы — попробуйте ещё раз.");
    } finally { setBusy(false); }
  };

  const list = (
    <div className="space-y-0.5">
      {options.map(g => <label key={g.id} className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 hover:bg-black/[0.03]">
        <input type="checkbox" checked={selectedIds.has(g.id)} disabled={busy}
          onChange={e => change(g.id, e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[#111]" />
        <span className="min-w-0">
          <span className="block break-words text-[12.5px] font-medium text-[#222]">{g.name}</span>
          {(g.kind || g.isActive === false) && <span className="block text-[10.5px] text-[#636366]">
            {g.kind && (GROUP_KINDS[g.kind] ?? g.kind)}{g.isActive === false && " · выключена"}
          </span>}
        </span>
      </label>)}
      {options.length === 0 && <p className="px-2 py-1.5 text-[12px] text-[#636366]">Доступных групп пока нет.</p>}
    </div>
  );

  if (compact) return <CompactGroups selected={selected} busy={busy} error={error}>{list}</CompactGroups>;

  return <div className="space-y-2" aria-busy={busy}>
    {list}
    <p className="text-[11px] text-[#636366]">Можно выбрать несколько групп. Изменения сохраняются сразу.</p>
    {busy && <p role="status" className="text-[11px] text-[#636366]">Сохранение…</p>}
    {error && <p role="alert" className="text-[12px] text-red-600">{error}</p>}
  </div>;
}

/**
 * Поле как у соседних селектов: что выбрано — видно, остальное под кликом.
 *
 * Список рисуется в портале поверх страницы, а не внутри блока: блоки
 * карточки (.surface) с размытием фона — каждый свой слой, и выпадающий
 * список уходил под следующий блок, какой z-index ему ни дай. Позиция — от
 * кнопки; если снизу не помещается — открывается вверх
 */
function CompactGroups({ selected, busy, error, children }: {
  selected: ResidentGroup[]; busy: boolean; error: string; children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number; maxHeight: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  // Клик мимо закрывает список — иначе он перекрывает соседние поля.
  // Список живёт в портале, поэтому «внутри» — это и поле, и сам список
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !menu.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", onKey); };
  }, [open]);

  // Список едет вместе с кнопкой при прокрутке и смене размера окна
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = button.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom - 8;
      const above = r.top - 8;
      const up = below < 200 && above > below;
      setPos({
        left: r.left, width: r.width,
        ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }),
        maxHeight: Math.min(260, Math.max(120, up ? above : below)),
      });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => { window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place); };
  }, [open]);

  return (
    <div className="relative" ref={box} aria-busy={busy}>
      <button
        ref={button}
        type="button" onClick={() => setOpen(v => !v)} disabled={busy}
        aria-expanded={open}
        className="w-full h-8 rounded-lg border border-black/10 bg-white/80 px-2 text-left text-[12.5px] flex items-center gap-1.5 hover:bg-white disabled:opacity-60"
      >
        <span className={`flex-1 min-w-0 truncate ${selected.length ? "text-[#111]" : "text-[#86868b]"}`}>
          {selected.length === 0 ? "не выбрано" : selected.map(g => g.name).join(", ")}
        </span>
        {selected.length > 1 && <span className="shrink-0 text-[10.5px] text-[#86868b] tabular-nums">{selected.length}</span>}
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-[#86868b] transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && pos && createPortal(
        <div ref={menu} style={{ position: "fixed", left: pos.left, width: Math.max(pos.width, 220), top: pos.top, bottom: pos.bottom, maxHeight: pos.maxHeight }}
          className="z-[70] overflow-y-auto rounded-xl border border-black/10 bg-white shadow-lg p-1">
          {children}
        </div>,
        document.body,
      )}
      {busy && <p role="status" className="mt-1 text-[10.5px] text-[#636366]">Сохранение…</p>}
      {error && <p role="alert" className="mt-1 text-[11px] text-red-600">{error}</p>}
    </div>
  );
}
