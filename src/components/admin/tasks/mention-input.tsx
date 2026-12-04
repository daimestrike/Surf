"use client";

import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { AtSign, FileText, Filter, Hash, CalendarDays, UserRound, Users, Zap, Megaphone, UsersRound, Briefcase, BarChart3 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Floating } from "@/components/ui/floating";
import { REF_KIND_LABEL, type RefKind, type RefOption } from "@/lib/task-refs";
import type { Ref } from "@/lib/task-ref-format";

const KIND_ICON: Record<RefKind, React.ElementType> = {
  staff: Briefcase, resident: UserRound, lead: Users, page: FileText, action: Zap, filter: Filter, stat: BarChart3,
  event: CalendarDays, group: UsersRound, mastermind: Hash, broadcast: Megaphone,
};

export interface MentionInputHandle { focus: () => void; insertAt: () => void }

/**
 * Поле с подсказками по @.
 *
 * Набираешь «@ива» — появляется список: сотрудник Иван, резидент Иванов,
 * а «@продл» найдёт «Заканчивается членство», «@расс» — «Создать рассылку».
 * В поле остаётся читаемое «@Иван Петров», адрес отсылки хранится в refs —
 * при сохранении текст собирается обратно функцией toTokens
 */
export const MentionInput = forwardRef<MentionInputHandle, {
  value: string;
  refs: Ref[];
  onChange: (text: string, refs: Ref[]) => void;
  placeholder?: string;
  rows?: number;
  className?: string;
  /** Ctrl/⌘+Enter — отправить */
  onSubmit?: () => void;
  autoFocus?: boolean;
}>(function MentionInput({ value, refs, onChange, placeholder, rows = 3, className, onSubmit, autoFocus }, ref) {
  const area = useRef<HTMLTextAreaElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState<{ start: number; text: string } | null>(null);
  const [options, setOptions] = useState<RefOption[]>([]);
  const [active, setActive] = useState(0);
  /**
   * Куда поставить курсор после вставки. Ставим сразу после того, как поле
   * получило новый текст, — не через кадр: иначе буквы, набранные в этот
   * промежуток, уезжали не туда («Проверь» превращалось в «оверь»)
   */
  const caretAfter = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = area.current;
    if (el && caretAfter.current !== null) {
      el.focus();
      el.setSelectionRange(caretAfter.current, caretAfter.current);
      caretAfter.current = null;
    }
  }, [value]);

  useImperativeHandle(ref, () => ({
    focus: () => area.current?.focus(),
    // Кнопка «@» в панели поля: ставит собачку под курсор и открывает список
    insertAt: () => {
      const el = area.current; if (!el) return;
      const pos = el.selectionStart ?? value.length;
      const needSpace = pos > 0 && !/\s/.test(value[pos - 1]);
      const next = value.slice(0, pos) + (needSpace ? " @" : "@") + value.slice(pos);
      onChange(next, refs);
      const caret = pos + (needSpace ? 2 : 1);
      setQuery({ start: caret - 1, text: "" });
      caretAfter.current = caret;
    },
  }), [value, refs, onChange]);

  // Подсказки с сервера: по мере набора, с небольшой задержкой
  useEffect(() => {
    if (!query) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/tasks/mentions?q=${encodeURIComponent(query.text)}`, { signal: ctrl.signal })
        .then(r => (r.ok ? r.json() : []))
        .then((list: RefOption[]) => { setOptions(list); setActive(0); })
        .catch(() => {});
    }, 120);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [query]);

  /** Есть ли под курсором начатое «@слово» */
  const detect = (text: string, caret: number) => {
    const before = text.slice(0, caret);
    const m = /(^|\s)@([^\s@]{0,40}(?: [^\s@]{0,20})?)$/.exec(before);
    setQuery(m ? { start: caret - m[2].length - 1, text: m[2] } : null);
  };

  const pick = (o: RefOption) => {
    const el = area.current;
    if (!el || !query) return;
    const caret = el.selectionStart ?? value.length;
    const insert = `@${o.label} `;
    const next = value.slice(0, query.start) + insert + value.slice(caret);
    const nextRefs = [...refs.filter(r => r.label !== o.label), { label: o.label, href: o.href }];
    caretAfter.current = query.start + insert.length;
    onChange(next, nextRefs);
    setQuery(null);
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (query && options.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); setActive(a => (a + 1) % options.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setActive(a => (a - 1 + options.length) % options.length); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pick(options[active]); return; }
      if (e.key === "Escape") { e.preventDefault(); setQuery(null); return; }
    }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && onSubmit) { e.preventDefault(); onSubmit(); }
  };


  return (
    <div className="relative" ref={wrap}>
      <textarea
        ref={area}
        value={value}
        rows={rows}
        autoFocus={autoFocus}
        placeholder={placeholder}
        onChange={e => { onChange(e.target.value, refs); detect(e.target.value, e.target.selectionStart ?? e.target.value.length); }}
        onKeyDown={onKey}
        onClick={e => detect(value, e.currentTarget.selectionStart ?? value.length)}
        onBlur={() => setTimeout(() => setQuery(null), 150)}
        className={cn("w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-[13px] leading-relaxed text-[#111] placeholder:text-[#86868b] focus:outline-none focus:ring-2 focus:ring-black/10 resize-y", className)}
      />
      {query && options.length > 0 && (
        <Floating anchor={wrap} maxHeight={288} gap={4}
          className="rounded-xl border border-black/[0.08] bg-white p-1 shadow-[0_8px_30px_rgba(0,0,0,0.12)]">
          {options.map((o, i) => {
            // Группы подряд: сотрудники, резиденты, действия… с подписью над первой
            const head = i === 0 || options[i - 1].kind !== o.kind ? REF_KIND_LABEL[o.kind] : null;
            const Icon = KIND_ICON[o.kind];
            return (
              <div key={`${o.kind}:${o.href}:${o.label}`}>
                {head && <p className="px-2.5 pt-2 pb-1 text-[10px] uppercase tracking-wide text-[#86868b] font-medium">{head}</p>}
                <button type="button" onMouseDown={e => { e.preventDefault(); pick(o); }} onMouseEnter={() => setActive(i)}
                  className={cn("w-full flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left", i === active ? "bg-black/[0.05]" : "")}>
                  <Icon className="h-3.5 w-3.5 shrink-0 text-[#6e6e73]" />
                  <span className="text-[13px] text-[#111] truncate">{o.label}</span>
                  {o.hint && <span className="ml-auto text-[11px] text-[#86868b] truncate max-w-[45%]">{o.hint}</span>}
                </button>
              </div>
            );
          })}
        </Floating>
      )}
    </div>
  );
});

/** Подсказка под полем — чтобы о @ узнали, не читая справку */
export function MentionHint() {
  return (
    <p className="flex items-center gap-1 text-[11px] text-[#86868b]">
      <AtSign className="h-3 w-3" />сотрудник, резидент, страница, действие или цифра — например «@расс», «@продл», «@стат»
    </p>
  );
}
