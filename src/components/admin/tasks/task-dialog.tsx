"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AtSign, Check, Paperclip, Send, Trash2, X, FileText, Download, Loader2 } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { ResidentPicker, type PickableResident } from "@/components/admin/resident-picker";
import { cn } from "@/lib/utils";
import { toMskInputValue } from "@/lib/msk";
import { useNow } from "@/components/admin/pipeline/types";
import { PRIORITY_INFO, dueForBucket, shiftDue } from "@/lib/task-due";
import { fromTokens, toTokens, type Ref } from "@/lib/task-ref-format";
import { MentionInput, MentionHint, type MentionInputHandle } from "./mention-input";
import { RefText } from "./ref-text";
import { ask, undoable } from "@/components/ui/feedback";

export interface Person { id: string; firstName: string; lastName: string | null }
export interface Staff { id: string; name: string }
export interface BoardColumn { id: string; boardId: string; name: string; order: number; isDone: boolean }
export interface Board { id: string; name: string; columns: BoardColumn[] }
interface TaskFile { id: string; file: string; name: string; mime: string; size: number; createdAt: string }
interface Comment { id: string; authorName: string; authorId: string; body: string; createdAt: string; files: TaskFile[] }
interface Detail {
  id: string; title: string; description: string; message: string; kind: string; dueAt: string | null; doneAt: string | null;
  createdAt: string; createdBy: string; boardId: string | null; columnId: string | null; priority: string;
  user: (Person & { stage: string }) | null; lead: Person | null;
  assignee: Staff | null; members: Person[]; files: TaskFile[]; comments: Comment[];
  canManage: boolean; me: string;
}

const personName = (p: Person) => `${p.firstName} ${p.lastName ?? ""}`.trim();
const fileUrl = (f: TaskFile) => `/api/tasks/files/${f.file}`;
const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} МБ` : `${Math.max(1, Math.round(n / 1024))} КБ`);
const when = (iso: string) => new Date(iso).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });
const KIND_LABEL: Record<string, string> = { onboarding: "внедрение", coffee_offer: "Квантум Кофе", event_offer: "мероприятие", payment_reminder: "оплата" };

async function reason(r: Response) {
  const d = await r.json().catch(() => null);
  return d?.error ?? `HTTP ${r.status}`;
}

/** Вложения: картинки — превью, остальное — строкой с именем и размером */
function Files({ files, onRemove }: { files: TaskFile[]; onRemove?: (f: TaskFile) => void }) {
  if (!files.length) return null;
  const images = files.filter(f => f.mime.startsWith("image/"));
  const other = files.filter(f => !f.mime.startsWith("image/"));
  return (
    <div className="space-y-1.5">
      {images.length > 0 && <div className="flex flex-wrap gap-2">
        {images.map(f => (
          <div key={f.id} className="group relative">
            <a href={fileUrl(f)} target="_blank" rel="noopener noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={fileUrl(f)} alt={f.name} className="h-24 max-w-[200px] rounded-lg border border-black/[0.08] object-cover" />
            </a>
            {onRemove && <button type="button" onClick={() => onRemove(f)} title="Удалить файл"
              className="absolute -right-1.5 -top-1.5 hidden h-5 w-5 items-center justify-center rounded-full bg-black/70 text-white group-hover:flex"><X className="h-3 w-3" /></button>}
          </div>
        ))}
      </div>}
      {other.map(f => (
        <div key={f.id} className="group flex items-center gap-2 rounded-lg bg-black/[0.03] px-2.5 py-1.5 text-[12px]">
          <FileText className="h-3.5 w-3.5 shrink-0 text-[#6e6e73]" />
          <a href={fileUrl(f)} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-[#111] hover:underline">{f.name}</a>
          <span className="shrink-0 text-[#86868b]">{kb(f.size)}</span>
          <a href={fileUrl(f)} download={f.name} className="shrink-0 text-[#86868b] hover:text-[#111]"><Download className="h-3.5 w-3.5" /></a>
          {onRemove && <button type="button" onClick={() => onRemove(f)} title="Удалить файл" className="shrink-0 text-[#a1a1a6] hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></button>}
        </div>
      ))}
    </div>
  );
}

function Side({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="space-y-1"><p className="text-[11px] uppercase tracking-wide text-[#86868b] font-medium">{label}</p>{children}</div>;
}
const SELECT = "w-full h-8 rounded-lg border border-black/10 bg-white px-2 text-[13px] text-[#111]";

/**
 * Окно задачи, как карточка в YouGile: слева — суть и обсуждение, справа —
 * где лежит, кто делает, к какому сроку, кто следит и про кого задача.
 * Всё сохраняется сразу, без кнопки «Сохранить» — кроме текста описания
 */
export function TaskDialog({ taskId, boards, staff, residents, onClose, onChanged }: {
  taskId: string; boards: Board[]; staff: Staff[]; residents: PickableResident[];
  onClose: () => void; onChanged: () => void;
}) {
  const [t, setT] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState<{ text: string; refs: Ref[] }>({ text: "", refs: [] });
  const [editingDesc, setEditingDesc] = useState(false);
  const [comment, setComment] = useState<{ text: string; refs: Ref[] }>({ text: "", refs: [] });
  const [pending, setPending] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [linking, setLinking] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const commentFiles = useRef<HTMLInputElement>(null);
  const commentBox = useRef<MentionInputHandle>(null);
  const descBox = useRef<MentionInputHandle>(null);
  const now = useNow();

  const load = useCallback(async () => {
    const r = await fetch(`/api/tasks/${taskId}`);
    if (!r.ok) { setError(await reason(r)); return; }
    const d: Detail = await r.json();
    setT(d); setTitle(d.title);
    setDesc(fromTokens(d.description));
  }, [taskId]);
  useEffect(() => { load(); }, [load]);

  const patch = async (body: Record<string, unknown>) => {
    setError("");
    const r = await fetch(`/api/tasks/${taskId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) { setError(await reason(r)); return false; }
    await load(); onChanged(); return true;
  };

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    const fd = new FormData();
    [...files].forEach(f => fd.append("files", f));
    setBusy(true);
    const r = await fetch(`/api/tasks/${taskId}/files`, { method: "POST", body: fd });
    setBusy(false);
    if (!r.ok) { setError(await reason(r)); return; }
    await load(); onChanged();
  };

  const removeFile = async (f: TaskFile) => {
    if (!await ask(`Удалить файл «${f.name}»?`)) return;
    const r = await fetch(`/api/tasks/${taskId}/files/${f.id}`, { method: "DELETE" });
    if (!r.ok) { setError(await reason(r)); return; }
    await load(); onChanged();
  };

  const send = async () => {
    const body = toTokens(comment.text.trim(), comment.refs);
    if (!body && !pending.length) return;
    const fd = new FormData();
    fd.append("body", body);
    pending.forEach(f => fd.append("files", f));
    setBusy(true); setError("");
    const r = await fetch(`/api/tasks/${taskId}/comments`, { method: "POST", body: fd });
    setBusy(false);
    if (!r.ok) { setError(await reason(r)); return; }
    setComment({ text: "", refs: [] }); setPending([]);
    await load(); onChanged();
  };

  const removeComment = async (c: Comment) => {
    undoable("Комментарий удалён", {
      url: `/api/tasks/${taskId}/comments/${c.id}`,
      hide: () => setT(x => x && { ...x, comments: x.comments.filter(k => k.id !== c.id) }),
      restore: () => { void load(); },
      done: () => onChanged(),
    });
  };

  const remove = async () => {
    if (!t || !await ask(`Удалить задачу «${t.title}»? Комментарии и файлы удалятся вместе с ней.`)) return;
    const r = await fetch(`/api/tasks/${taskId}`, { method: "DELETE" });
    if (!r.ok) { setError(await reason(r)); return; }
    onChanged(); onClose();
  };

  if (!t) {
    return <Modal open onClose={onClose} title="Задача" width="lg">
      {error ? <p className="text-[13px] text-red-600">{error}</p> : <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-[#86868b]" /></div>}
    </Modal>;
  }

  const board = boards.find(b => b.id === t.boardId) ?? boards[0];
  const column = board?.columns.find(c => c.id === t.columnId) ?? board?.columns.find(c => c.isDone === !!t.doneAt) ?? board?.columns[0];
  const memberIds = t.members.map(m => m.id);
  const overdue = t.dueAt && !t.doneAt && new Date(t.dueAt).getTime() < now;

  return (
    <Modal open onClose={onClose} title={board ? `${board.name} · ${column?.name ?? ""}` : "Задача"} width="xl">
      <div className="grid md:grid-cols-[minmax(0,1fr)_220px] gap-5">
        {/* ── Суть и обсуждение ── */}
        <div className="min-w-0 space-y-4">
          <div className="flex items-start gap-2.5">
            <button onClick={() => patch({ done: !t.doneAt })} title={t.doneAt ? "Вернуть в работу" : "Отметить выполненной"}
              className={cn("mt-1 h-5 w-5 shrink-0 rounded-full border-2 flex items-center justify-center transition-colors",
                t.doneAt ? "border-emerald-500 bg-emerald-500 text-white" : "border-black/20 hover:border-emerald-500")}>
              {t.doneAt && <Check className="h-3 w-3" />}
            </button>
            <textarea value={title} rows={1} onChange={e => setTitle(e.target.value)}
              onBlur={() => title.trim() && title.trim() !== t.title && patch({ title })}
              onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); (e.target as HTMLTextAreaElement).blur(); } }}
              className={cn("flex-1 resize-none bg-transparent text-[18px] font-semibold leading-snug text-[#111] outline-none field-sizing-content", t.doneAt && "line-through text-[#6e6e73]")} />
          </div>

          {/* Описание: просмотр с плашками отсылок, по клику — правка */}
          <div className="space-y-1.5">
            <p className="text-[11px] uppercase tracking-wide text-[#86868b] font-medium">Описание и указания</p>
            {editingDesc ? <>
              <MentionInput ref={descBox} value={desc.text} refs={desc.refs} autoFocus rows={5}
                onChange={(text, refs) => setDesc({ text, refs })}
                onSubmit={async () => { if (await patch({ description: toTokens(desc.text, desc.refs) })) setEditingDesc(false); }}
                placeholder="Что сделать, к чему прийти. @ — сослаться на человека, страницу или действие" />
              <div className="flex items-center gap-2">
                <MentionHint />
                <div className="ml-auto flex gap-1.5">
                  <Button size="sm" variant="ghost" onClick={() => descBox.current?.insertAt()} title="Вставить отсылку"><AtSign className="h-3.5 w-3.5" /></Button>
                  <Button size="sm" variant="outline" onClick={() => { setDesc(fromTokens(t.description)); setEditingDesc(false); }}>Отмена</Button>
                  <Button size="sm" onClick={async () => { if (await patch({ description: toTokens(desc.text, desc.refs) })) setEditingDesc(false); }}>Сохранить</Button>
                </div>
              </div>
            </> : (
              <button onClick={() => setEditingDesc(true)} className="block w-full rounded-xl px-3 py-2 text-left hover:bg-black/[0.03] -mx-3">
                {t.description
                  ? <RefText text={t.description} className="text-[13px] leading-relaxed text-[#333]" />
                  : <span className="text-[13px] text-[#86868b]">Добавить описание — что сделать, ссылки @ на людей и страницы…</span>}
              </button>
            )}
            {t.message && <p className="rounded-lg bg-black/[0.03] px-3 py-2 text-[12px] text-[#4a4a4f]">{t.message}</p>}
          </div>

          {/* Файлы задачи */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <p className="text-[11px] uppercase tracking-wide text-[#86868b] font-medium">Файлы{t.files.length ? ` · ${t.files.length}` : ""}</p>
              <button onClick={() => fileInput.current?.click()} disabled={busy} className="flex items-center gap-1 text-[12px] text-[#636366] hover:text-[#111]">
                <Paperclip className="h-3.5 w-3.5" />Прикрепить
              </button>
              <input ref={fileInput} type="file" multiple className="hidden" onChange={e => { upload(e.target.files); e.target.value = ""; }} />
            </div>
            <Files files={t.files} onRemove={removeFile} />
          </div>

          {/* Обсуждение */}
          <div className="space-y-3 border-t border-black/[0.06] pt-4">
            <p className="text-[11px] uppercase tracking-wide text-[#86868b] font-medium">Комментарии{t.comments.length ? ` · ${t.comments.length}` : ""}</p>
            {t.comments.map(c => (
              <div key={c.id} className="group flex gap-2.5">
                <div className="h-7 w-7 shrink-0 rounded-full bg-black/[0.06] flex items-center justify-center text-[11px] font-semibold text-[#3f3f44]">
                  {c.authorName.split(" ").map(w => w[0]).slice(0, 2).join("")}
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="text-[12px]"><span className="font-medium text-[#111]">{c.authorName}</span> <span className="text-[#86868b]">{when(c.createdAt)}</span>
                    {(c.authorId === t.me || t.canManage) && <button onClick={() => removeComment(c)} className="ml-2 hidden text-[#a1a1a6] hover:text-red-600 group-hover:inline"><Trash2 className="inline h-3 w-3" /></button>}
                  </p>
                  {c.body && <RefText text={c.body} className="text-[13px] leading-relaxed text-[#333]" />}
                  <Files files={c.files} />
                </div>
              </div>
            ))}

            <div className="space-y-1.5">
              <MentionInput ref={commentBox} value={comment.text} refs={comment.refs} rows={2}
                onChange={(text, refs) => setComment({ text, refs })} onSubmit={send}
                placeholder="Написать комментарий… @ — упомянуть коллегу или сослаться на страницу" />
              {pending.length > 0 && <div className="flex flex-wrap gap-1.5">
                {pending.map((f, i) => <span key={i} className="inline-flex items-center gap-1 rounded-md bg-black/[0.05] px-2 py-0.5 text-[12px]">
                  <Paperclip className="h-3 w-3" />{f.name}
                  <button onClick={() => setPending(p => p.filter((_, j) => j !== i))}><X className="h-3 w-3 text-[#6e6e73]" /></button>
                </span>)}
              </div>}
              <div className="flex items-center gap-1.5">
                <Button size="sm" variant="ghost" onClick={() => commentBox.current?.insertAt()} title="Упомянуть: @"><AtSign className="h-3.5 w-3.5" /></Button>
                <Button size="sm" variant="ghost" onClick={() => commentFiles.current?.click()} title="Приложить файлы или картинки"><Paperclip className="h-3.5 w-3.5" /></Button>
                <input ref={commentFiles} type="file" multiple className="hidden" onChange={e => { setPending(p => [...p, ...(e.target.files ? [...e.target.files] : [])]); e.target.value = ""; }} />
                <span className="text-[11px] text-[#a1a1a6] hidden sm:inline">Ctrl+Enter — отправить</span>
                <Button size="sm" className="ml-auto" disabled={busy || (!comment.text.trim() && !pending.length)} onClick={send}>
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}Отправить
                </Button>
              </div>
            </div>
          </div>
          {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-[12px] text-red-700">{error}</p>}
        </div>

        {/* ── Где, кто, когда ── */}
        <div className="space-y-3.5 md:border-l md:border-black/[0.06] md:pl-5">
          <Side label="Доска">
            <select className={SELECT} value={board?.id ?? ""} onChange={e => patch({ boardId: e.target.value })}>
              {boards.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Side>
          <Side label="Колонка">
            <select className={SELECT} value={column?.id ?? ""} onChange={e => patch({ columnId: e.target.value, orderedIds: [] })}>
              {board?.columns.map(c => <option key={c.id} value={c.id}>{c.name}{c.isDone ? " ✓" : ""}</option>)}
            </select>
          </Side>
          <Side label="Ответственный">
            <select className={SELECT} value={t.assignee?.id ?? ""} disabled={!t.canManage} onChange={e => patch({ assigneeId: e.target.value || null })}
              title={t.canManage ? undefined : "Передать задачу другому может супер-администратор"}>
              <option value="">— не назначен</option>
              {t.assignee && !staff.some(s => s.id === t.assignee!.id) && <option value={t.assignee.id}>{t.assignee.name}</option>}
              {staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Side>
          <Side label="Срочность">
            <div className="flex rounded-lg border border-black/10 p-0.5">
              {(["urgent", "normal", "low"] as const).map(p => (
                <button key={p} onClick={() => p !== t.priority && patch({ priority: p })}
                  className={cn("flex-1 h-7 rounded-md text-[12px] transition-colors",
                    t.priority === p ? (p === "urgent" ? "bg-red-600 text-white" : p === "low" ? "bg-sky-600 text-white" : "bg-[#111] text-white") : "text-[#545458] hover:bg-black/[0.04]")}>
                  {PRIORITY_INFO[p].label}
                </button>
              ))}
            </div>
          </Side>
          <Side label="Срок">
            <input type="datetime-local" className={cn(SELECT, overdue && "border-red-300 text-red-600")}
              value={t.dueAt ? toMskInputValue(t.dueAt) : ""}
              onChange={e => patch({ dueAt: e.target.value || null })} />
            {overdue && <p className="text-[11px] text-red-600">просрочено</p>}
            {/* Перенос в одно нажатие — время суток сохраняется */}
            <div className="flex flex-wrap gap-1">
              {([
                ["Сегодня", () => dueForBucket("today", t.dueAt)],
                ["Завтра", () => dueForBucket("tomorrow", t.dueAt)],
                ["+3 дня", () => shiftDue(t.dueAt, 3)],
                ["+неделя", () => shiftDue(t.dueAt, 7)],
              ] as const).map(([label, value]) => (
                <button key={label} onClick={() => patch({ dueAt: value() })}
                  className="h-6 px-2 rounded-md bg-black/[0.04] text-[11px] text-[#3f3f44] hover:bg-black/[0.08]">{label}</button>
              ))}
              {t.dueAt && <button onClick={() => patch({ dueAt: null })} className="h-6 px-2 rounded-md text-[11px] text-[#86868b] hover:text-red-600">Без срока</button>}
            </div>
          </Side>
          <Side label="Участники">
            <div className="flex flex-wrap gap-1">
              {t.members.map(m => (
                <span key={m.id} className="inline-flex items-center gap-1 rounded-full bg-black/[0.05] pl-2 pr-1 py-0.5 text-[12px]">
                  {personName(m)}
                  <button onClick={() => patch({ memberIds: memberIds.filter(id => id !== m.id) })} title="Убрать"><X className="h-3 w-3 text-[#6e6e73]" /></button>
                </span>
              ))}
            </div>
            <select className={SELECT} value="" onChange={e => e.target.value && patch({ memberIds: [...memberIds, e.target.value] })}>
              <option value="">+ Добавить участника</option>
              {staff.filter(s => !memberIds.includes(s.id)).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <p className="text-[11px] text-[#a1a1a6]">Видят задачу и получают упоминания</p>
          </Side>
          <Side label="Про кого">
            {t.user || t.lead ? (
              <div className="flex items-center gap-1.5">
                <Link href={t.user ? `/users/${t.user.id}` : `/pipeline?card=lead:${t.lead!.id}`} className="min-w-0 flex-1 truncate text-[13px] font-medium text-blue-700 hover:underline">
                  {personName((t.user ?? t.lead)!)}
                </Link>
                <span className="text-[11px] text-[#86868b]">{t.user ? "резидент" : "заявка"}</span>
                <button onClick={() => patch({ userId: null, leadId: null })} title="Отвязать"><X className="h-3 w-3 text-[#6e6e73]" /></button>
              </div>
            ) : linking ? (
              <ResidentPicker residents={residents} value="" autoFocus onChange={id => { setLinking(false); if (id) patch({ userId: id }); }} />
            ) : (
              <button onClick={() => setLinking(true)} className="text-[12px] text-[#636366] hover:text-[#111]">+ Привязать резидента</button>
            )}
          </Side>
          <div className="space-y-0.5 border-t border-black/[0.06] pt-3 text-[11px] text-[#86868b]">
            <p>Создана {when(t.createdAt)}{t.createdBy ? ` · ${t.createdBy}` : ""}</p>
            {KIND_LABEL[t.kind] && <p>Автоматическая: {KIND_LABEL[t.kind]}</p>}
          </div>
          {t.canManage && <button onClick={remove} className="flex items-center gap-1.5 text-[12px] text-[#86868b] hover:text-red-600"><Trash2 className="h-3.5 w-3.5" />Удалить задачу</button>}
        </div>
      </div>
    </Modal>
  );
}
