"use client";

import { useEffect, useRef, useState } from "react";
import { VIDEO_ACTIONS, MAX_VIDEO_BYTES, type VideoNoteItem } from "@/lib/video-note-types";

async function jsonResult(res: Response) {
  // Ответ может быть не от приложения, а HTML-страницей nginx (502 при
  // перезапуске, 413 при большом файле) — тогда JSON.parse даёт бессмысленный
  // «Unexpected token '<'». Показываем понятную причину
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error || (res.status >= 500
      ? "Сервер перезапускается или недоступен — повторите через минуту"
      : `Не удалось выполнить запрос (HTTP ${res.status})`));
  }
  if (data === null) throw new Error("Сервер вернул неожиданный ответ — повторите попытку");
  return data;
}

export function VideoNotePicker({ botId, value, onChange, disabled = false }: {
  botId: string; value: string; onChange: (id: string) => void; disabled?: boolean;
}) {
  const [videos, setVideos] = useState<VideoNoteItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const currentBot = useRef(botId);
  useEffect(() => {
    let active = true;
    currentBot.current = botId;
    if (botId) fetch(`/api/bots/${botId}/video-notes`).then(jsonResult).then(d => { if (active) setVideos(d.videos); }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; currentBot.current = ""; };
  }, [botId]);
  async function upload(file?: File) {
    if (!file || !botId) return;
    if (file.size > MAX_VIDEO_BYTES) { setError("Максимальный размер — 20 МБ"); return; }
    const owner = botId;
    setBusy(true); setError("");
    try {
      const form = new FormData(); form.set("file", file);
      const video = await fetch(`/api/bots/${owner}/video-notes`, { method: "POST", body: form }).then(jsonResult);
      if (currentBot.current === owner) { setVideos(v => [video, ...v]); onChange(video.id); }
    } catch (e) { if (currentBot.current === owner) setError((e as Error).message); }
    finally { setBusy(false); if (input.current) input.current.value = ""; }
  }
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label="Видеокружок" className="border rounded-lg p-2 text-sm max-w-full" value={value} disabled={!botId || disabled || busy} onChange={e => onChange(e.target.value)}>
        <option value="">Без кружка</option>
        {videos.map(v => <option key={v.id} value={v.id}>{v.name} · {v.duration} сек.</option>)}
      </select>
      <button type="button" disabled={!botId || disabled || busy} className="text-sm underline disabled:opacity-40" onClick={() => input.current?.click()}>{busy ? "Проверка и загрузка…" : "Загрузить кружок"}</button>
      <input ref={input} type="file" accept="video/mp4,.mp4" className="hidden" onChange={e => upload(e.target.files?.[0])} />
    </div>
    <p className="text-xs text-gray-500">Квадратный MP4 (H.264), до 60 секунд и 20 МБ. Текст отправится отдельно после кружка.</p>
    {value && <video key={value} aria-label="Предпросмотр кружка" src={`/api/video-notes/${value}`} controls playsInline preload="metadata" className="w-40 h-40 rounded-full object-cover bg-black" />}
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
  </div>;
}

/** Выбор адресанта обязателен и для ручных отправок, и для рассылок. */
export function BotVideoComposer({ botId, videoNoteId, onChange, disabled = false }: {
  botId: string; videoNoteId: string; onChange: (botId: string, videoNoteId: string) => void; disabled?: boolean;
}) {
  const [bots, setBots] = useState<{ id: string; displayName: string; username: string; isPrimary: boolean }[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    fetch("/api/bots").then(jsonResult).then(d => { if (active) setBots(d); }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);
  const effective = botId || bots.find(b => b.isPrimary)?.id || "";
  return <div className="space-y-2">
    <label className="block text-xs text-gray-500">Бот-отправитель
      <select aria-label="Бот-отправитель" value={effective} disabled={disabled} onChange={e => onChange(e.target.value, "")} className="ml-2 border rounded-lg p-2 text-sm">
        {!effective && <option value="">Выберите бота</option>}
        {bots.map(b => <option key={b.id} value={b.id}>{b.displayName} {b.username ? `(@${b.username})` : ""}</option>)}
      </select>
    </label>
    <VideoNotePicker key={effective} botId={effective} value={videoNoteId} onChange={id => onChange(effective, id)} disabled={disabled} />
    {error && <p role="alert" className="text-red-600 text-sm">{error}</p>}
  </div>;
}

export function BotVideoActions({ botId, modules }: { botId: string; modules: string[] }) {
  const [rules, setRules] = useState<Record<string, { videoNoteId: string; lastError: string }>>({});
  const [action, setAction] = useState("start");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    fetch(`/api/bots/${botId}/video-notes`).then(jsonResult).then(d => {
      if (!active) return;
      const next = Object.fromEntries(d.actions.map((a: { action: string; videoNoteId: string; lastError: string }) => [a.action, a]));
      setRules(next); setValue(next.start?.videoNoteId || ""); setLoaded(true);
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [botId]);
  async function save() {
    setBusy(true); setError(""); setMessage("");
    try {
      await fetch(`/api/bots/${botId}/video-notes`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, videoNoteId: value }) }).then(jsonResult);
      setRules(r => ({ ...r, [action]: { videoNoteId: value, lastError: "" } }));
      setMessage("Сохранено. Настройка действует со следующего действия в боте.");
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <div className="surface p-5 space-y-4">
    <h2 className="font-semibold text-sm">Видеокружки: приветствие и действия</h2>
    <p className="text-xs text-gray-500">Выберите действие и кружок для этого бота. При каждом /start приветствие отправляется заново. «Без кружка» отключает видео; текст и кнопки сохраняются.</p>
    <label className="block text-sm">Действие
      <select aria-label="Действие бота" disabled={!loaded || busy} className="ml-2 border rounded-lg p-2" value={action} onChange={e => { setAction(e.target.value); setValue(rules[e.target.value]?.videoNoteId || ""); setMessage(""); setError(""); }}>
        {VIDEO_ACTIONS.filter(a => a.module === "all" || modules.includes(a.module)).map(a => <option key={a.key} value={a.key}>{a.label}{rules[a.key]?.videoNoteId ? " · настроен" : ""}</option>)}
      </select>
    </label>
    <VideoNotePicker key={`${botId}:${action}`} botId={botId} value={value} onChange={id => { setValue(id); setMessage(""); }} disabled={!loaded || busy} />
    <button type="button" disabled={!loaded || busy} onClick={save} className="rounded-lg bg-black text-white px-4 py-2 text-sm disabled:opacity-40">{busy ? "Сохранение…" : "Сохранить кружок для действия"}</button>
    {message && <p role="status" className="text-sm text-emerald-700">{message}</p>}
    {(error || rules[action]?.lastError) && <p role="alert" className="text-sm text-red-600">{error || rules[action]?.lastError}</p>}
  </div>;
}
