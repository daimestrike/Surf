"use client";

import { useCallback, useEffect, useState } from "react";
import { Send, Upload, Trash2, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Modal } from "@/components/ui/modal";
import { fmtDateTime, reasonOf } from "@/components/admin/pipeline/types";
import { notify, ask, undoable } from "@/components/ui/feedback";

export type DocKind = "contract" | "invoice";

/** Одна строка документа: файл, отметка отправки, кнопки. Общая для заявки и резидента */
export function DocRow({ label, file, sentAt, busy, onUpload, onSend, onDelete, hint, readOnly = false }: {
  label: string; file: string | null; sentAt: string | null; busy: boolean;
  onUpload: (f: File) => void; onSend: () => void; onDelete: () => void; hint?: string; readOnly?: boolean;
}) {
  return (
    <div className="rounded-[10px] border border-black/[0.06] bg-white/60 px-3 py-2 space-y-1">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-[#111]">{label}</p>
          {file
            ? <a href={`/api/documents/${file}`} target="_blank" rel="noreferrer" className="text-[11px] text-[#3f3f44] hover:underline truncate block">{file}</a>
            : <p className="text-[11px] text-[#86868b]">файл не загружен</p>}
          {sentAt && <p className="text-[11px] text-emerald-700">отправлен {fmtDateTime(sentAt)}</p>}
        </div>
        {!readOnly && <div className="flex gap-1 shrink-0">
          <label className="h-7 px-2 inline-flex items-center gap-1 rounded-lg border border-black/10 bg-white/80 text-[12px] cursor-pointer hover:bg-white">
            <Upload className="h-3 w-3" />{file ? "Заменить" : "Загрузить"}
            <input type="file" className="hidden" accept=".pdf,.doc,.docx,.jpg,.png" onChange={e => { const f = e.target.files?.[0]; if (f) onUpload(f); e.target.value = ""; }} />
          </label>
          {file && <Button size="sm" disabled={busy} onClick={onSend} className="h-7"><Send className="h-3 w-3" />{sentAt ? "Ещё раз" : "Отправить"}</Button>}
          {file && <Button size="sm" variant="ghost" disabled={busy} onClick={onDelete} className="h-7 w-7 px-0"><Trash2 className="h-3 w-3" /></Button>}
        </div>}
      </div>
      {!readOnly && hint && <p className="text-[11px] text-[#86868b]">{hint}</p>}
    </div>
  );
}

export interface ArchiveDoc {
  id: string; kind: string; title: string; file: string; originalName: string;
  size: number; note: string; sentAt: string | null; uploadedBy: string; createdAt: string;
  leadId: string | null; userId: string | null;
}

const KINDS = [
  { key: "contract", label: "Договор" },
  { key: "invoice", label: "Счёт" },
  { key: "act", label: "Акт" },
  { key: "addendum", label: "Допсоглашение" },
  { key: "other", label: "Другое" },
] as const;
const kindLabel = (k: string) => KINDS.find(x => x.key === k)?.label ?? "Документ";

const KIND_TONE: Record<string, string> = {
  contract: "bg-indigo-50 text-indigo-700",
  invoice: "bg-amber-50 text-amber-700",
  act: "bg-emerald-50 text-emerald-700",
  addendum: "bg-sky-50 text-sky-700",
  other: "bg-black/[0.05] text-[#4a4a4f]",
};

const fmtSize = (n: number) => n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} МБ` : n > 0 ? `${Math.max(1, Math.round(n / 1024))} КБ` : "";

/**
 * Архив документов карточки — у резидента и у заявки один и тот же.
 *
 * Раньше было два слота, «договор» и «счёт», по одному файлу: новый счёт
 * затирал старый, акт положить было некуда, а главным действием выглядела
 * отправка в бота. Теперь это хранилище: файлов сколько угодно, у каждого
 * вид, название и примечание; отправить человеку — отдельная кнопка, по
 * желанию. Документы заявки переезжают в карточку резидента при входе в клуб.
 */
export function DocumentsArchive({ target, hasTelegram, onChanged }: {
  target: { userId: string } | { leadId: string };
  hasTelegram: boolean;
  onChanged?: () => void | Promise<void>;
}) {
  const key = "userId" in target ? `userId=${target.userId}` : `leadId=${target.leadId}`;
  const [docs, setDocs] = useState<ArchiveDoc[] | null>(null);
  const [kind, setKind] = useState<string>("contract");
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState<ArchiveDoc | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const r = await fetch(`/api/card-documents?${key}`);
    if (r.ok) setDocs(await r.json()); else setError(await reasonOf(r));
  }, [key]);
  // Первая загрузка — промисом, а не через load(): так состояние меняется
  // только по ответу сервера, и прерванный запрос не перетрёт новую карточку
  useEffect(() => {
    const c = new AbortController();
    fetch(`/api/card-documents?${key}`, { signal: c.signal })
      .then(async r => (r.ok ? r.json() : Promise.reject(new Error(await reasonOf(r)))))
      .then(d => { if (!c.signal.aborted) setDocs(d); })
      .catch(e => { if (!c.signal.aborted) setError(e instanceof Error ? e.message : "Не удалось загрузить документы"); });
    return () => c.abort();
  }, [key]);

  const done = async () => { await load(); await onChanged?.(); };

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy("upload"); setError("");
    // Несколько файлов разом — каждый отдельной записью того вида, что выбран
    for (const file of Array.from(files)) {
      const fd = new FormData();
      fd.append("userId" in target ? "userId" : "leadId", "userId" in target ? target.userId : target.leadId);
      fd.append("kind", kind);
      fd.append("file", file);
      const r = await fetch("/api/card-documents", { method: "POST", body: fd });
      if (!r.ok) { setError(`${file.name}: ${await reasonOf(r)}`); break; }
    }
    setBusy("");
    await done();
  };

  const send = async (d: ArchiveDoc) => {
    if (!await ask(`Отправить «${d.title}» человеку в Telegram?`)) return;
    setBusy(d.id); setError("");
    const r = await fetch(`/api/card-documents/${d.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "send" }) });
    setBusy("");
    if (!r.ok) { setError(await reasonOf(r)); return; }
    await done();
  };

  const remove = async (d: ArchiveDoc) => {
    undoable(`«${d.title}» удалён из архива`, {
      url: `/api/card-documents/${d.id}`,
      hide: () => setDocs(list => list && list.filter(x => x.id !== d.id)),
      restore: () => { void load(); },
      done: () => { void onChanged?.(); },
    });
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <select value={kind} onChange={e => setKind(e.target.value)} aria-label="Вид документа"
          className="h-7 rounded-lg border border-black/10 bg-white/80 px-2 text-[12px]">
          {KINDS.map(k => <option key={k.key} value={k.key}>{k.label}</option>)}
        </select>
        <label className={`h-7 px-2.5 inline-flex items-center gap-1 rounded-lg bg-[#111] text-white text-[12px] cursor-pointer hover:bg-[#222] ${busy === "upload" ? "opacity-50 pointer-events-none" : ""}`}>
          <Upload className="h-3 w-3" />{busy === "upload" ? "Загружаем…" : "Добавить файл"}
          <input type="file" multiple className="hidden" accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png"
            onChange={e => { upload(e.target.files); e.target.value = ""; }} />
        </label>
        <span className="text-[11px] text-[#86868b]">PDF, Word, Excel, фото · до 20 МБ</span>
      </div>

      {error && <p role="alert" className="text-[12px] text-red-600">{error}</p>}
      {!docs && !error && <p className="text-[12px] text-[#86868b]">Загрузка…</p>}
      {docs?.length === 0 && <p className="text-[12px] text-[#86868b]">Документов пока нет</p>}

      {docs && docs.length > 0 && (
        <ul className="divide-y divide-black/[0.05] rounded-[10px] border border-black/[0.06] bg-white/60">
          {docs.map(d => (
            <li key={d.id} className="group flex items-start gap-2 px-2.5 py-2">
              <span className={`mt-0.5 shrink-0 rounded px-1.5 py-px text-[10px] font-medium ${KIND_TONE[d.kind] ?? KIND_TONE.other}`}>{kindLabel(d.kind)}</span>
              <div className="min-w-0 flex-1">
                <a href={`/api/documents/${d.file}?name=${encodeURIComponent(d.originalName || d.title)}`} target="_blank" rel="noreferrer"
                  className="block text-[13px] font-medium text-[#111] hover:underline truncate">{d.title}</a>
                <p className="text-[11px] text-[#86868b] truncate">
                  {fmtDateTime(d.createdAt)}{d.uploadedBy ? ` · ${d.uploadedBy}` : ""}{d.size ? ` · ${fmtSize(d.size)}` : ""}
                  {d.leadId && "userId" in target ? " · из заявки" : ""}
                </p>
                {d.note && <p className="text-[11px] text-[#4a4a4f] whitespace-pre-wrap break-words">{d.note}</p>}
                {d.sentAt && <p className="text-[11px] text-emerald-700">отправлен в Telegram {fmtDateTime(d.sentAt)}</p>}
              </div>
              <div className="flex shrink-0 items-center gap-0.5 opacity-60 group-hover:opacity-100">
                {hasTelegram && (
                  <button onClick={() => send(d)} disabled={busy === d.id} title={d.sentAt ? "Отправить ещё раз" : "Отправить в Telegram"}
                    className="w-6 h-6 rounded-md flex items-center justify-center text-[#636366] hover:text-[#111] hover:bg-black/[0.05] disabled:opacity-40"><Send className="h-3 w-3" /></button>
                )}
                <button onClick={() => setEditing(d)} title="Изменить название, вид, примечание"
                  className="w-6 h-6 rounded-md flex items-center justify-center text-[#636366] hover:text-[#111] hover:bg-black/[0.05]"><Pencil className="h-3 w-3" /></button>
                <button onClick={() => remove(d)} disabled={busy === d.id} title="Удалить"
                  className="w-6 h-6 rounded-md flex items-center justify-center text-[#636366] hover:text-red-600 hover:bg-red-50 disabled:opacity-40"><Trash2 className="h-3 w-3" /></button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {!hasTelegram && docs && docs.length > 0 && (
        <p className="text-[11px] text-[#86868b]">Человек не заходил в бота — документы хранятся здесь, отправить их можно будет после подключения.</p>
      )}

      {editing && <EditDoc doc={editing} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await done(); }} />}
    </div>
  );
}

function EditDoc({ doc, onClose, onSaved }: { doc: ArchiveDoc; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(doc.title);
  const [kind, setKind] = useState(doc.kind);
  const [note, setNote] = useState(doc.note);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    const r = await fetch(`/api/card-documents/${doc.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, kind, note }) });
    setBusy(false);
    if (!r.ok) { notify(await reasonOf(r)); return; }
    onSaved();
  };

  return (
    <Modal open onClose={onClose} title="Документ">
      <div className="space-y-3">
        <div>
          <label className="text-[11px] font-medium text-[#636366] block mb-1">Название</label>
          <Input value={title} onChange={e => setTitle(e.target.value)} />
        </div>
        <div>
          <label className="text-[11px] font-medium text-[#636366] block mb-1">Вид</label>
          <select value={kind} onChange={e => setKind(e.target.value)} className="h-9 w-full rounded-xl border border-black/10 bg-white/80 px-3 text-[13px]">
            {KINDS.map(k => <option key={k.key} value={k.key}>{k.label}</option>)}
          </select>
        </div>
        <div>
          <label className="text-[11px] font-medium text-[#636366] block mb-1">Примечание</label>
          <Textarea rows={3} value={note} onChange={e => setNote(e.target.value)} placeholder="Например: подписан обеими сторонами, оригинал у Артура" />
        </div>
        {doc.originalName && <p className="text-[11px] text-[#86868b]">Файл: {doc.originalName}</p>}
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="outline" onClick={onClose}>Отмена</Button>
          <Button size="sm" disabled={busy || !title.trim()} onClick={save}>{busy ? "Сохраняем…" : "Сохранить"}</Button>
        </div>
      </div>
    </Modal>
  );
}
