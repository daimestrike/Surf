"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileText, Pencil, Plus, Search, Settings2, Trash2, Wand2 } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RichText } from "@/components/ui/rich-text";
import { notify, undoable } from "@/components/ui/feedback";
import { htmlToPlain, isEmptyHtml } from "@/lib/tg-html";
import { fillTemplate, TEMPLATE_VARS, DEFAULT_TEMPLATES, type TemplateContext } from "@/lib/reply-templates";
import { cn } from "@/lib/utils";

export interface ReplyTemplate { id: string; title: string; text: string; uses: number }
type Ctx = Pick<TemplateContext, "manager" | "nextEvent" | "appUrl">;

/** Шаблоны и подстановки — общие для диалогов и поздравлений */
export function useReplyTemplates() {
  const [templates, setTemplates] = useState<ReplyTemplate[] | null>(null);
  const [context, setContext] = useState<Ctx>({});
  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/reply-templates", { cache: "no-store" });
      if (!r.ok) { setTemplates([]); return; }
      const data = await r.json();
      setTemplates(data.templates ?? []);
      setContext(data.context ?? {});
    } catch { setTemplates([]); }
  }, []);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);
  return { templates, context, reload: load, setTemplates };
}

/** Отметка «вставили» — частые шаблоны поднимаются наверх списка */
export const markUsed = (id: string) => { void fetch(`/api/reply-templates/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ used: true }) }).catch(() => {}); };

/**
 * Список шаблонов над полем ответа. Поиск сразу в фокусе, стрелки и Enter
 * работают — менеджер не отрывает руки от клавиатуры
 */
export function TemplatePicker({ templates, context, person, onPick, onClose, onManage }: {
  templates: ReplyTemplate[] | null; context: Ctx;
  person: Pick<TemplateContext, "firstName" | "lastName">;
  onPick: (html: string) => void; onClose: () => void; onManage: () => void;
}) {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (templates ?? []).filter(t => !s || t.title.toLowerCase().includes(s) || htmlToPlain(t.text).toLowerCase().includes(s));
  }, [templates, q]);

  // Клик мимо — закрыть
  useEffect(() => {
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) onClose(); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [onClose]);

  const pick = (t: ReplyTemplate) => {
    markUsed(t.id);
    onPick(fillTemplate(t.text, { ...context, ...person }));
  };

  return (
    <div ref={box} role="dialog" aria-label="Шаблоны ответов"
      className="absolute bottom-full left-0 right-0 mb-2 z-20 rounded-2xl border border-black/10 bg-white shadow-[0_12px_40px_rgba(0,0,0,0.16)] overflow-hidden">
      <div className="flex items-center gap-2 border-b border-black/[0.06] px-3 py-2">
        <Search className="h-3.5 w-3.5 text-[#6e6e73]" />
        <input
          autoFocus value={q} placeholder="Найти шаблон…"
          onChange={e => { setQ(e.target.value); setActive(0); }}
          onKeyDown={e => {
            if (e.key === "Escape") { e.preventDefault(); onClose(); }
            else if (e.key === "ArrowDown") { e.preventDefault(); setActive(a => Math.min(a + 1, list.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
            else if (e.key === "Enter") { e.preventDefault(); if (list[active]) pick(list[active]); }
          }}
          className="flex-1 bg-transparent text-[13px] text-[#111] outline-none placeholder:text-[#86868b]"
        />
        <button type="button" onClick={onManage} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[#3f3f44] hover:bg-black/[0.05]">
          <Settings2 className="h-3 w-3" />Настроить
        </button>
      </div>
      <div className="max-h-[300px] overflow-y-auto py-1">
        {templates === null ? (
          <p className="px-4 py-6 text-center text-[12px] text-[#6e6e73]">Загружаем…</p>
        ) : templates.length === 0 ? (
          <div className="px-4 py-5 text-center">
            <p className="text-[12px] text-[#545458]">Шаблонов пока нет.</p>
            <button type="button" onClick={onManage} className="mt-2 text-[12px] font-semibold text-[#111] underline underline-offset-2">Добавить готовые или свои</button>
          </div>
        ) : list.length === 0 ? (
          <p className="px-4 py-6 text-center text-[12px] text-[#6e6e73]">Ничего не нашли</p>
        ) : list.map((t, i) => (
          <button key={t.id} type="button" onMouseEnter={() => setActive(i)} onClick={() => pick(t)}
            className={cn("block w-full px-4 py-2 text-left", i === active ? "bg-black/[0.05]" : "hover:bg-black/[0.03]")}>
            <span className="block text-[13px] font-medium text-[#111]">{t.title}</span>
            <span className="block truncate text-[12px] text-[#545458]">{htmlToPlain(fillTemplate(t.text, { ...context, ...person }))}</span>
          </button>
        ))}
      </div>
      <p className="border-t border-black/[0.06] px-3 py-1.5 text-[11px] text-[#6e6e73]">
        Имя и ближайшее мероприятие подставятся сами. Текст можно поправить перед отправкой
      </p>
    </div>
  );
}

/** Окно настройки шаблонов: список, правка, готовый набор для старта */
export function TemplateManager({ open, onClose, templates, setTemplates, onChanged }: {
  open: boolean; onClose: () => void; templates: ReplyTemplate[] | null;
  setTemplates: React.Dispatch<React.SetStateAction<ReplyTemplate[] | null>>; onChanged: () => void;
}) {
  const [editing, setEditing] = useState<ReplyTemplate | "new" | null>(null);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);

  const startEdit = (t: ReplyTemplate | "new") => {
    setEditing(t);
    setTitle(t === "new" ? "" : t.title);
    setText(t === "new" ? "" : t.text);
  };

  const save = async () => {
    if (!title.trim() || isEmptyHtml(text)) { notify("Нужны название и текст"); return; }
    setSaving(true);
    const isNew = editing === "new";
    const r = await fetch(isNew ? "/api/reply-templates" : `/api/reply-templates/${(editing as ReplyTemplate).id}`, {
      method: isNew ? "POST" : "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, text }),
    });
    setSaving(false);
    if (!r.ok) { notify(`Не удалось сохранить\n\n${(await r.json().catch(() => ({})))?.error ?? r.status}`); return; }
    setEditing(null);
    onChanged();
  };

  const addDefaults = async () => {
    const r = await fetch("/api/reply-templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ defaults: true }) });
    if (!r.ok) { notify("Не удалось добавить шаблоны"); return; }
    const { added } = await r.json();
    notify(added ? `Добавлено шаблонов: ${added}` : "Готовые шаблоны уже есть", "success");
    onChanged();
  };

  const remove = (t: ReplyTemplate) => undoable(`Шаблон «${t.title}» удалён`, {
    url: `/api/reply-templates/${t.id}`,
    hide: () => setTemplates(list => list && list.filter(x => x.id !== t.id)),
    restore: onChanged,
  });

  const missingDefaults = DEFAULT_TEMPLATES.filter(d => !(templates ?? []).some(t => t.title === d.title)).length;

  return (
    <Modal open={open} onClose={() => { setEditing(null); onClose(); }} title={editing ? (editing === "new" ? "Новый шаблон" : "Шаблон") : "Шаблоны ответов"} width="lg">
      {editing ? (
        <div className="space-y-3">
          <div>
            <label className="text-[12px] font-medium text-[#3f3f44] block mb-1">Название</label>
            <Input value={title} onChange={e => setTitle(e.target.value)} placeholder="Например: Как оплатить" autoFocus />
          </div>
          <div>
            <label className="text-[12px] font-medium text-[#3f3f44] block mb-1">Текст</label>
            <RichText value={text} onChange={setText} placeholder="{имя}, добрый день! …" rows={6} />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {TEMPLATE_VARS.map(v => (
                <button key={v.key} type="button" title={v.hint} onClick={() => setText(t => (t ? `${t} ${v.key}` : v.key))}
                  className="rounded-full bg-black/[0.05] px-2.5 py-1 text-[11px] font-medium text-[#3f3f44] hover:bg-black/[0.09]">
                  {v.key} <span className="font-normal text-[#6e6e73]">— {v.hint}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-black/[0.06]">
            <Button variant="outline" size="sm" onClick={() => setEditing(null)}>Назад</Button>
            <Button size="sm" onClick={save} disabled={saving}>{saving ? "Сохраняем…" : "Сохранить"}</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => startEdit("new")} className="gap-1.5"><Plus className="h-3.5 w-3.5" />Новый шаблон</Button>
            {missingDefaults > 0 && (
              <Button variant="outline" size="sm" onClick={addDefaults} className="gap-1.5">
                <Wand2 className="h-3.5 w-3.5" />Добавить готовые ({missingDefaults})
              </Button>
            )}
          </div>
          {(templates ?? []).length === 0 ? (
            <p className="rounded-xl bg-black/[0.03] px-4 py-6 text-center text-[12px] text-[#545458]">
              Начните с готовых: приветствие, ближайшее мероприятие, оплата, поздравление с днём рождения.
            </p>
          ) : (
            <ul className="divide-y divide-black/[0.05] rounded-xl border border-black/[0.06]">
              {(templates ?? []).map(t => (
                <li key={t.id} className="flex items-start gap-3 px-3 py-2.5">
                  <FileText className="h-4 w-4 mt-0.5 shrink-0 text-[#6e6e73]" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-medium text-[#111]">{t.title}</p>
                    <p className="text-[12px] text-[#545458] line-clamp-2 whitespace-pre-line">{htmlToPlain(t.text)}</p>
                    {t.uses > 0 && <p className="text-[11px] text-[#6e6e73] mt-0.5">использовали {t.uses} раз</p>}
                  </div>
                  <button type="button" onClick={() => startEdit(t)} aria-label={`Изменить «${t.title}»`} className="w-8 h-8 shrink-0 rounded-lg flex items-center justify-center text-[#6e6e73] hover:text-[#111] hover:bg-black/[0.05]">
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" onClick={() => remove(t)} aria-label={`Удалить «${t.title}»`} className="w-8 h-8 shrink-0 rounded-lg flex items-center justify-center text-[#86868b] hover:text-red-600 hover:bg-red-50">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Modal>
  );
}
