"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Sparkles, Trash2, Send, Loader2, X, Search, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Modal } from "@/components/ui/modal";
import { cn } from "@/lib/utils";
import { matchesQuery } from "@/lib/task-refs";
import { AUDIENCES, QUESTION_KINDS, questionMessage, type QuestionView } from "@/lib/survey-core";

export interface DraftQuestion { key: string; text: string; kind: string; options: string[]; allowOther: boolean; optional: boolean }
export interface SurveyData {
  id: string; title: string; intro: string; thanks: string; eventId: string | null;
  audience: string; audienceRef: string; anonymous: boolean; status: string;
  questions: Array<{ id: string; text: string; kind: string; options: string[]; allowOther: boolean; optional: boolean }>;
}
interface EventOption { id: string; title: string; date: string }
interface Person { id: string; firstName: string; lastName: string | null; telegramId: string | null; isStaff?: boolean }

const newKey = () => Math.random().toString(36).slice(2, 10);
const blank = (kind = "single"): DraftQuestion => ({ key: newKey(), text: "", kind, options: kind === "single" || kind === "multi" ? ["", ""] : [], allowOther: false, optional: kind === "text" });
const day = (iso: string) => new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Moscow" });
const needsOptions = (kind: string) => kind === "single" || kind === "multi";

async function json(method: string, url: string, body?: unknown) {
  const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error(d?.error ?? `HTTP ${r.status}`);
  return d;
}

/**
 * Конструктор черновика: кому, вопросы с кнопками, превью как в Telegram.
 * Сохраняется кнопкой и сам перед отправкой — так в бот не уйдёт старая версия
 */
export function SurveyEditor({ survey, onSaved, onSent }: { survey: SurveyData; onSaved: () => void; onSent: () => void }) {
  const [title, setTitle] = useState(survey.title);
  const [intro, setIntro] = useState(survey.intro);
  const [thanks, setThanks] = useState(survey.thanks);
  const [eventId, setEventId] = useState(survey.eventId ?? "");
  const [audience, setAudience] = useState(survey.audience);
  const [groupId, setGroupId] = useState(survey.audience === "group" ? survey.audienceRef : "");
  const [selected, setSelected] = useState<string[]>(() => {
    if (survey.audience !== "selected") return [];
    try { return JSON.parse(survey.audienceRef || "[]"); } catch { return []; }
  });
  const [anonymous, setAnonymous] = useState(survey.anonymous);
  const [questions, setQuestions] = useState<DraftQuestion[]>(() =>
    survey.questions.length ? survey.questions.map(q => ({ ...q, key: q.id, options: needsOptions(q.kind) ? q.options : [] })) : [blank("rating")]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [preview, setPreview] = useState(0);

  const [events, setEvents] = useState<EventOption[]>([]);
  const [groups, setGroups] = useState<Array<{ id: string; name: string; memberships: unknown[] }>>([]);
  // key — для какой аудитории посчитано: пока не совпадает с текущей, идёт пересчёт
  const [reach, setReach] = useState<{ count: number; sample: string[]; key: string } | null>(null);

  const [aiOpen, setAiOpen] = useState(false);
  const [aiBusy, setAiBusy] = useState<string | null>(null);
  const [confirmSend, setConfirmSend] = useState(false);
  const [sending, setSending] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    fetch("/api/events?includeArchived=1").then(r => (r.ok ? r.json() : []))
      .then((list: EventOption[]) => setEvents(list.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 60))).catch(() => {});
    fetch("/api/club-groups").then(r => (r.ok ? r.json() : { groups: [] })).then(d => setGroups(d.groups ?? [])).catch(() => {});
  }, []);

  const audienceRef = audience === "group" ? groupId : audience === "selected" ? selected : "";
  const reachKey = JSON.stringify([audience, audienceRef, eventId]);
  const reachLoading = reach?.key !== reachKey;
  // Сколько человек получат — пересчёт с задержкой, чтобы не дёргать сервер на каждую галочку
  useEffect(() => {
    const t = setTimeout(() => {
      json("POST", "/api/surveys/audience", { audience, audienceRef, eventId: eventId || null })
        .then(d => setReach({ ...d, key: reachKey })).catch(() => setReach({ count: 0, sample: [], key: reachKey }));
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reachKey]);

  const touch = () => { setDirty(true); setError(""); };
  const patchQ = (key: string, p: Partial<DraftQuestion>) => { setQuestions(qs => qs.map(q => (q.key === key ? { ...q, ...p } : q))); touch(); };
  const move = (i: number, d: -1 | 1) => {
    setQuestions(qs => { const n = [...qs]; const j = i + d; if (j < 0 || j >= n.length) return qs; [n[i], n[j]] = [n[j], n[i]]; return n; });
    setPreview(i + d); touch();
  };

  const payload = () => ({
    title, intro, thanks, eventId: eventId || null, audience, audienceRef, anonymous,
    questions: questions.map(q => ({ text: q.text, kind: q.kind, options: needsOptions(q.kind) ? q.options.map(o => o.trim()).filter(Boolean) : [], allowOther: q.allowOther, optional: q.optional })),
  });

  const save = async (): Promise<boolean> => {
    setSaving(true); setError("");
    try {
      await json("PATCH", `/api/surveys/${survey.id}`, payload());
      setDirty(false); setSavedAt(new Date()); onSaved();
      return true;
    } catch (e) { setError((e as Error).message); return false; }
    finally { setSaving(false); }
  };

  const send = async () => {
    setSending(true);
    if (!(await save())) { setSending(false); setConfirmSend(false); return; }
    try { await json("POST", `/api/surveys/${survey.id}/send`); setConfirmSend(false); onSent(); }
    catch (e) { setError((e as Error).message); setConfirmSend(false); }
    finally { setSending(false); }
  };

  const suggestOptions = async (q: DraftQuestion) => {
    setAiBusy(q.key);
    try {
      const d = await json("POST", "/api/surveys/ai", { mode: "options", question: q.text });
      patchQ(q.key, { options: d.options });
    } catch (e) { setError((e as Error).message); }
    finally { setAiBusy(null); }
  };

  const applyDraft = (d: { title: string; intro: string; questions: Omit<DraftQuestion, "key">[] }) => {
    if (d.title) setTitle(d.title);
    if (d.intro) setIntro(d.intro);
    setQuestions(d.questions.map(q => ({ ...q, key: newKey(), options: needsOptions(q.kind) ? q.options : [] })));
    setPreview(0); touch(); setAiOpen(false);
  };

  // Предупреждение до отправки — что ещё не так с вопросами
  const problems = useMemo(() => {
    const out: string[] = [];
    if (!title.trim()) out.push("Назовите опрос");
    if (!questions.length) out.push("Добавьте хотя бы один вопрос");
    questions.forEach((q, i) => {
      if (!q.text.trim()) out.push(`Вопрос ${i + 1}: впишите текст`);
      else if (needsOptions(q.kind) && q.options.filter(o => o.trim()).length < 2) out.push(`Вопрос ${i + 1}: нужно хотя бы два варианта`);
    });
    if (audience === "event" && !eventId) out.push("Выберите мероприятие — или другую аудиторию");
    if (audience === "group" && !groupId) out.push("Выберите группу");
    if (audience === "selected" && !selected.length) out.push("Отметьте, кому отправить");
    else if (!reachLoading && reach && !reach.count) out.push("Получателей нет — у людей в этой аудитории нет Telegram");
    return out;
  }, [title, questions, audience, eventId, groupId, selected, reach, reachLoading]);

  const pq = questions[Math.min(preview, questions.length - 1)];

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-4 min-w-0">
        {/* О чём и кому */}
        <section className="surface p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[13px] font-semibold text-[#111]">Опрос</h2>
            <Button size="sm" variant="outline" onClick={() => setAiOpen(true)}><Sparkles className="h-3.5 w-3.5" />Составить с ИИ</Button>
          </div>
          <Field label="Название — видно в боте жирным">
            <Input value={title} onChange={e => { setTitle(e.target.value); touch(); }} maxLength={120} placeholder="Как прошла встреча?" />
          </Field>
          <Field label="Вступление — зачем опрос и сколько займёт">
            <Textarea value={intro} onChange={e => { setIntro(e.target.value); touch(); }} rows={2} className="min-h-[60px]" placeholder="Ответьте на 4 вопроса — это минута. Нам важно ваше мнение." />
          </Field>
          <Field label="Мероприятие — необязательно">
            <NativeSelect value={eventId} onChange={e => { setEventId(e.target.value); touch(); }} className="w-full">
              <option value="">Без мероприятия</option>
              {events.map(e => <option key={e.id} value={e.id}>{e.title} · {day(e.date)}</option>)}
            </NativeSelect>
          </Field>
        </section>

        <section className="surface p-4 space-y-3">
          <h2 className="text-[13px] font-semibold text-[#111]">Кому</h2>
          <div className="flex flex-wrap gap-1.5">
            {AUDIENCES.map(a => (
              <button key={a.key} type="button" onClick={() => { setAudience(a.key); touch(); }}
                className={cn("h-8 rounded-full px-3 text-[12.5px] border transition-colors",
                  audience === a.key ? "bg-[#111] text-white border-[#111]" : "bg-white/70 border-black/10 text-[#333] hover:bg-white")}>
                {a.label}
              </button>
            ))}
          </div>
          {audience === "event" && !eventId && <p className="text-[12px] text-amber-700">Выберите мероприятие выше — опрос получат его участники.</p>}
          {audience === "event" && eventId && <p className="text-[12px] text-[#6e6e73]">Кто был записан и не отмечен «не пришёл».</p>}
          {audience === "paying" && <p className="text-[12px] text-[#6e6e73]">Резиденты с действующей оплатой — без сотрудников.</p>}
          {audience === "all" && <p className="text-[12px] text-[#6e6e73]">Все активные в клубе с Telegram, кроме сотрудников и вышедших.</p>}
          {audience === "group" && (
            <NativeSelect value={groupId} onChange={e => { setGroupId(e.target.value); touch(); }} className="w-full">
              <option value="">Выберите группу…</option>
              {groups.map(g => <option key={g.id} value={g.id}>{g.name} · {g.memberships.length} чел.</option>)}
            </NativeSelect>
          )}
          {audience === "selected" && (
            <div className="flex items-center gap-2 flex-wrap">
              <Button size="sm" variant="outline" onClick={() => setPickerOpen(true)}><Plus className="h-3.5 w-3.5" />{selected.length ? `Выбрано: ${selected.length}` : "Выбрать людей"}</Button>
              {selected.length > 0 && <button className="text-[12px] text-[#6e6e73] hover:text-[#111]" onClick={() => { setSelected([]); touch(); }}>очистить</button>}
            </div>
          )}
          <div className="rounded-xl bg-black/[0.03] px-3 py-2 text-[12.5px] text-[#333] flex items-center gap-2">
            {reachLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin text-[#6e6e73]" /> : <span className="text-[15px] font-semibold tabular-nums">{reach?.count ?? 0}</span>}
            <span className="text-[#545458] truncate">
              {reachLoading ? "считаем…" : `получат в боте${reach?.sample.length ? ` — ${reach.sample.join(", ")}${(reach.count ?? 0) > reach.sample.length ? " и др." : ""}` : ""}`}
            </span>
          </div>
          <label className="flex items-center justify-between gap-3 pt-1">
            <span>
              <span className="block text-[12.5px] text-[#111]">Анонимный опрос</span>
              <span className="block text-[11.5px] text-[#6e6e73]">В результатах не будет имён — честнее отвечают на неудобные вопросы</span>
            </span>
            <Switch checked={anonymous} onChange={v => { setAnonymous(v); touch(); }} label="Анонимный опрос" />
          </label>
        </section>

        {/* Вопросы */}
        <section className="space-y-2.5">
          <h2 className="text-[13px] font-semibold text-[#111] px-1">Вопросы <span className="text-[#6e6e73] font-normal">· {questions.length}</span></h2>
          {questions.map((q, i) => (
            <div key={q.key} onFocusCapture={() => setPreview(i)} onPointerDownCapture={() => setPreview(i)}
              className={cn("surface p-3.5 space-y-2.5", preview === i && "ring-2 ring-black/10")}>
              <div className="flex items-center gap-2">
                <span className="h-6 w-6 shrink-0 rounded-full bg-black/[0.06] text-[11.5px] font-semibold flex items-center justify-center">{i + 1}</span>
                <NativeSelect value={q.kind} className="w-48" onChange={e => {
                  const kind = e.target.value;
                  patchQ(q.key, { kind, options: needsOptions(kind) ? (q.options.length >= 2 ? q.options : ["", ""]) : q.options });
                }}>
                  {QUESTION_KINDS.map(k => <option key={k.key} value={k.key}>{k.label}</option>)}
                </NativeSelect>
                <span className="hidden sm:inline text-[11.5px] text-[#86868b] truncate">{QUESTION_KINDS.find(k => k.key === q.kind)?.hint}</span>
                <div className="ml-auto flex items-center">
                  <IconBtn title="Выше" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-3.5 w-3.5" /></IconBtn>
                  <IconBtn title="Ниже" disabled={i === questions.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-3.5 w-3.5" /></IconBtn>
                  <IconBtn title="Удалить вопрос" onClick={() => { setQuestions(qs => qs.filter(x => x.key !== q.key)); setPreview(p => Math.max(0, Math.min(p, questions.length - 2))); touch(); }}><Trash2 className="h-3.5 w-3.5" /></IconBtn>
                </div>
              </div>
              <Textarea value={q.text} onChange={e => patchQ(q.key, { text: e.target.value })} rows={2} className="min-h-[52px]" placeholder={q.kind === "rating" ? "Как вам мероприятие в целом?" : q.kind === "text" ? "Что нам улучшить?" : "Что было самым полезным?"} />

              {needsOptions(q.kind) && (
                <div className="space-y-1.5">
                  {q.options.map((o, k) => (
                    <div key={k} className="flex items-center gap-1.5">
                      <span className="w-5 text-center text-[12px] text-[#a1a1a6]">{q.kind === "multi" ? "☐" : "○"}</span>
                      <Input value={o} maxLength={60} placeholder={`Вариант ${k + 1}`} className="h-8"
                        onChange={e => patchQ(q.key, { options: q.options.map((x, j) => (j === k ? e.target.value : x)) })}
                        onKeyDown={e => { if (e.key === "Enter" && q.options.length < 12) { e.preventDefault(); patchQ(q.key, { options: [...q.options.slice(0, k + 1), "", ...q.options.slice(k + 1)] }); } }} />
                      <IconBtn title="Убрать вариант" disabled={q.options.length <= 2} onClick={() => patchQ(q.key, { options: q.options.filter((_, j) => j !== k) })}><X className="h-3.5 w-3.5" /></IconBtn>
                    </div>
                  ))}
                  <div className="flex items-center gap-2 pl-6 flex-wrap">
                    <Button size="sm" variant="ghost" disabled={q.options.length >= 12} onClick={() => patchQ(q.key, { options: [...q.options, ""] })}><Plus className="h-3.5 w-3.5" />Вариант</Button>
                    <Button size="sm" variant="ghost" disabled={!q.text.trim() || aiBusy === q.key} onClick={() => suggestOptions(q)}>
                      {aiBusy === q.key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}Варианты от ИИ
                    </Button>
                  </div>
                </div>
              )}
              {q.kind === "rating" && <p className="text-[11.5px] text-[#6e6e73] pl-1">Кнопки 1 2 3 4 5 — в результатах будет средняя оценка</p>}

              <div className="flex items-center gap-4 flex-wrap pt-0.5">
                {needsOptions(q.kind) && (
                  <Toggle checked={q.allowOther} onChange={v => patchQ(q.key, { allowOther: v })}>Кнопка «Другое — напишу сам»</Toggle>
                )}
                <Toggle checked={q.optional} onChange={v => patchQ(q.key, { optional: v })}>Можно пропустить</Toggle>
              </div>
            </div>
          ))}
          <div className="flex flex-wrap gap-1.5">
            {QUESTION_KINDS.map(k => (
              <Button key={k.key} size="sm" variant="outline" disabled={questions.length >= 20}
                onClick={() => { setQuestions(qs => [...qs, blank(k.key)]); setPreview(questions.length); touch(); }}>
                <Plus className="h-3.5 w-3.5" />{k.label}
              </Button>
            ))}
          </div>
        </section>

        <section className="surface p-4 space-y-2">
          <Field label="Сообщение в конце — после последнего ответа">
            <Textarea value={thanks} onChange={e => { setThanks(e.target.value); touch(); }} rows={2} className="min-h-[52px]" />
          </Field>
        </section>
      </div>

      {/* Справа: превью и отправка — не уезжают при прокрутке */}
      <aside className="space-y-3 lg:sticky lg:top-4 self-start">
        <div className="surface p-4 space-y-3">
          {problems.length > 0 ? (
            <ul className="space-y-1">{problems.slice(0, 4).map(p => <li key={p} className="text-[12px] text-amber-700">• {p}</li>)}</ul>
          ) : (
            <p className="text-[12px] text-emerald-700 flex items-center gap-1.5"><Check className="h-3.5 w-3.5" />Готово к отправке</p>
          )}
          {error && <p className="text-[12px] text-red-600">{error}</p>}
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={save} disabled={saving || !dirty}>{saving ? "Сохраняем…" : dirty ? "Сохранить" : "Сохранено"}</Button>
            <Button className="flex-1" disabled={problems.length > 0 || !reach?.count || reachLoading} onClick={() => setConfirmSend(true)}><Send className="h-3.5 w-3.5" />Отправить</Button>
          </div>
          {savedAt && !dirty && <p className="text-[11px] text-[#86868b]">Сохранено в {savedAt.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}</p>}
        </div>

        {pq && <TelegramPreview survey={{ title, intro }} q={pq} index={Math.min(preview, questions.length - 1)} total={questions.length} />}
        {questions.length > 1 && (
          <div className="flex justify-center gap-1">
            {questions.map((q, i) => (
              <button key={q.key} title={`Вопрос ${i + 1}`} onClick={() => setPreview(i)} className={cn("h-1.5 rounded-full transition-all", i === preview ? "w-5 bg-[#111]" : "w-1.5 bg-black/15")} />
            ))}
          </div>
        )}
      </aside>

      <AiDraftModal open={aiOpen} onClose={() => setAiOpen(false)} eventId={eventId} hasQuestions={questions.some(q => q.text.trim())} onApply={applyDraft} />

      <Modal open={confirmSend} onClose={() => !sending && setConfirmSend(false)} title="Отправить опрос?">
        <div className="space-y-3">
          <p className="text-[13px] text-[#333]">
            Бот пришлёт первый вопрос <b>{reach?.count ?? 0}</b> {plural(reach?.count ?? 0, "человеку", "людям", "людям")}. После отправки вопросы менять нельзя — чтобы ответы не перепутались. Дослать новым людям можно будет позже.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmSend(false)} disabled={sending}>Отмена</Button>
            <Button onClick={send} disabled={sending}>{sending ? "Отправляем…" : "Отправить"}</Button>
          </div>
        </div>
      </Modal>

      <PeoplePicker open={pickerOpen} onClose={() => setPickerOpen(false)} selected={selected} onChange={ids => { setSelected(ids); touch(); }} />
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><label className="text-[11px] font-medium text-[#636366] block mb-1">{label}</label>{children}</div>;
}

function IconBtn({ children, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...p} className="h-7 w-7 rounded-lg flex items-center justify-center text-[#6e6e73] hover:bg-black/[0.06] hover:text-[#111] disabled:opacity-30 disabled:pointer-events-none">{children}</button>;
}

function Toggle({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex items-center gap-1.5 text-[12px] text-[#3f3f44] cursor-pointer select-none">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="h-3.5 w-3.5 accent-[#111]" />
      {children}
    </label>
  );
}

export const plural = (n: number, one: string, few: string, many: string) => {
  const a = Math.abs(n) % 100, b = a % 10;
  return a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many;
};

/** Как вопрос выглядит в Telegram — тем же кодом, что собирает сообщение бота */
export function TelegramPreview({ survey, q, index, total }: { survey: { title: string; intro: string }; q: QuestionView; index: number; total: number }) {
  const m = questionMessage(
    { title: survey.title || "Название опроса", intro: survey.intro },
    { ...q, text: q.text || "Текст вопроса", options: q.options.map((o, i) => o.trim() || `Вариант ${i + 1}`) },
    index, total, "preview", { first: index === 0 },
  );
  return (
    <div className="rounded-2xl bg-[#c9d8c2] dark:bg-[#1f2a22] p-3">
      <p className="text-[10.5px] text-center text-black/40 mb-2">Так увидит резидент</p>
      <div className="rounded-2xl rounded-bl-md bg-white px-3 py-2 text-[13px] leading-snug text-[#111] shadow-sm whitespace-pre-wrap break-words"
        // Текст экранирован в questionMessage — свои здесь только <b> и <i>
        dangerouslySetInnerHTML={{ __html: m.text }} />
      <div className="mt-1 space-y-1">
        {m.keyboard.inline_keyboard.map((row, r) => (
          <div key={r} className="flex gap-1">
            {row.map((b, k) => <div key={k} className="flex-1 truncate rounded-lg bg-white/60 px-2 py-1.5 text-center text-[12px] font-medium text-[#2b5278]">{b.text}</div>)}
          </div>
        ))}
      </div>
    </div>
  );
}

function AiDraftModal({ open, onClose, eventId, hasQuestions, onApply }: {
  open: boolean; onClose: () => void; eventId: string; hasQuestions: boolean;
  onApply: (d: { title: string; intro: string; questions: Omit<DraftQuestion, "key">[] }) => void;
}) {
  const [goal, setGoal] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async () => {
    setBusy(true); setError("");
    try { onApply(await json("POST", "/api/surveys/ai", { goal, eventId: eventId || undefined })); setGoal(""); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Составить опрос с ИИ">
      <div className="space-y-3">
        <p className="text-[12.5px] text-[#545458]">Опишите, что хотите узнать. {eventId ? "ИИ учтёт выбранное мероприятие." : "Можно выбрать мероприятие — ИИ учтёт его."} Потом всё можно поправить.</p>
        <Textarea value={goal} onChange={e => setGoal(e.target.value)} rows={3} autoFocus
          placeholder={eventId ? "Например: понравился ли спикер, удобно ли место, придут ли на следующую встречу" : "Например: какие темы встреч интересны резидентам на осень и в какой день удобнее"} />
        {hasQuestions && <p className="text-[11.5px] text-amber-700">Текущие вопросы заменятся предложенными.</p>}
        {error && <p className="text-[12px] text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Отмена</Button>
          <Button onClick={run} disabled={busy || (!goal.trim() && !eventId)}>{busy ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />Думаем…</> : <><Sparkles className="h-3.5 w-3.5" />Предложить</>}</Button>
        </div>
      </div>
    </Modal>
  );
}

/** Выбор людей вручную: поиск по имени, только с Telegram — иначе бот не напишет */
function PeoplePicker({ open, onClose, selected, onChange }: { open: boolean; onClose: () => void; selected: string[]; onChange: (ids: string[]) => void }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [q, setQ] = useState("");
  const loaded = useRef(false);
  useEffect(() => {
    if (!open || loaded.current) return;
    loaded.current = true;
    fetch("/api/users").then(r => (r.ok ? r.json() : [])).then((list: Person[]) =>
      setPeople(list.filter(p => p.telegramId).sort((a, b) => a.firstName.localeCompare(b.firstName, "ru")))).catch(() => setPeople([]));
  }, [open]);
  const set = new Set(selected);
  const shown = (people ?? []).filter(p => !q.trim() || matchesQuery(`${p.firstName} ${p.lastName ?? ""}`, q)).slice(0, 200);
  const toggle = (id: string) => onChange(set.has(id) ? selected.filter(x => x !== id) : [...selected, id]);
  return (
    <Modal open={open} onClose={onClose} title={`Кому отправить${selected.length ? ` · ${selected.length}` : ""}`}>
      <div className="space-y-2">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#86868b]" />
          <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Поиск по имени" className="pl-8" autoFocus />
        </div>
        <div className="max-h-[50vh] overflow-y-auto rounded-xl border border-black/[0.06] divide-y divide-black/[0.04]">
          {people === null ? <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-[#86868b]" /></div>
            : shown.length === 0 ? <p className="py-6 text-center text-[12.5px] text-[#6e6e73]">Никого не нашли</p>
            : shown.map(p => (
              <label key={p.id} className="flex items-center gap-2.5 px-3 py-2 text-[13px] cursor-pointer hover:bg-black/[0.02]">
                <input type="checkbox" checked={set.has(p.id)} onChange={() => toggle(p.id)} className="h-3.5 w-3.5 accent-[#111]" />
                <span className="truncate">{p.firstName} {p.lastName ?? ""}</span>
                {p.isStaff && <span className="ml-auto text-[10.5px] text-[#86868b]">сотрудник</span>}
              </label>
            ))}
        </div>
        <div className="flex justify-between items-center">
          <span className="text-[11.5px] text-[#86868b]">Только люди с Telegram</span>
          <Button onClick={onClose}>Готово</Button>
        </div>
      </div>
    </Modal>
  );
}
