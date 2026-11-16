"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, CalendarDays, Loader2, MoreHorizontal, Lock, Unlock, Send, Trash2, BarChart3, ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { cn } from "@/lib/utils";
import { QUESTION_KINDS, SURVEY_STATUS } from "@/lib/survey-core";
import { SurveyEditor, TelegramPreview, type SurveyData } from "@/components/admin/surveys/editor";
import { SurveyResults, type Results } from "@/components/admin/surveys/results";

type Survey = SurveyData & { sentAt: string | null; closedAt: string | null; createdAt: string };

/**
 * Опрос: черновик — конструктор, отправленный — результаты.
 * Пока бот рассылает, страница опрашивает сервер и показывает, сколько ушло
 */
export default function SurveyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const [survey, setSurvey] = useState<Survey | null | undefined>(undefined);
  const [results, setResults] = useState<Results | null>(null);
  const [tab, setTab] = useState<"edit" | "results" | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const r = await fetch(`/api/surveys/${id}`);
    const d: Survey | null = r.ok ? await r.json() : null;
    setSurvey(d);
    if (d) setTab(t => t ?? (d.status === "draft" ? "edit" : "results"));
    return d;
  }, [id]);
  const loadResults = useCallback(async () => {
    const r = await fetch(`/api/surveys/${id}/results`);
    if (r.ok) setResults(await r.json());
  }, [id]);

  useEffect(() => { load(); loadResults(); }, [load, loadResults]);

  // Рассылка идёт в фоне: обновляем, пока не закончится, а потом — ответы раз в 15 секунд
  const status = survey?.status;
  useEffect(() => {
    if (status !== "sending" && status !== "active") return;
    const t = setInterval(() => { if (status === "sending") load(); loadResults(); }, status === "sending" ? 2000 : 15000);
    return () => clearInterval(t);
  }, [status, load, loadResults]);

  const act = async (method: string, url: string, body?: unknown) => {
    setError("");
    const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const d = await r.json().catch(() => null);
    if (!r.ok) { setError(d?.error ?? `HTTP ${r.status}`); return null; }
    return d;
  };

  if (survey === undefined) return <div className="flex justify-center py-20"><Loader2 className="h-6 w-6 animate-spin text-[#86868b]" /></div>;
  if (survey === null) return (
    <div className="py-20 text-center">
      <p className="text-[14px] text-[#111]">Опрос не найден</p>
      <Link href="/surveys" className="text-[13px] text-[#545458] hover:underline">← ко всем опросам</Link>
    </div>
  );

  const st = SURVEY_STATUS[survey.status] ?? SURVEY_STATUS.draft;
  const draft = survey.status === "draft";

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <Link href="/surveys" className="mt-1 h-8 w-8 shrink-0 rounded-lg flex items-center justify-center text-[#545458] hover:bg-black/[0.06]" title="Все опросы"><ArrowLeft className="h-4 w-4" /></Link>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="font-heading font-bold text-[20px] text-[#111] tracking-[-0.02em] truncate">{survey.title}</h1>
            <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium inline-flex items-center gap-1", st.tone)}>
              {survey.status === "sending" && <Loader2 className="h-3 w-3 animate-spin" />}{st.label}
            </span>
          </div>
          <p className="text-[12px] text-[#6e6e73] mt-0.5 flex items-center gap-2 flex-wrap">
            {results?.event && <span className="inline-flex items-center gap-1"><CalendarDays className="h-3 w-3" />{results.event.title}</span>}
            {survey.status === "sending" && results && <span>ушло {results.stats.sent}…</span>}
            {survey.sentAt && <span>отправлен {new Date(survey.sentAt).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" })}</span>}
            {survey.anonymous && <span>анонимный</span>}
          </p>
        </div>
        <Menu trigger={<Button variant="ghost" size="icon" aria-label="Действия"><MoreHorizontal className="h-4 w-4" /></Button>}>
          {survey.status === "active" && (
            <>
              <MenuItem icon={Send} hint="Тем, кто добавился в аудиторию или кому не дошло" onSelect={async () => { const d = await act("POST", `/api/surveys/${id}/send`); if (d) { await load(); loadResults(); } }}>
                Дослать новым получателям
              </MenuItem>
              <MenuItem icon={Lock} hint="Кнопки в боте перестанут принимать ответы" onSelect={async () => { if (await act("PATCH", `/api/surveys/${id}`, { status: "closed" })) load(); }}>
                Завершить приём ответов
              </MenuItem>
            </>
          )}
          {survey.status === "closed" && (
            <MenuItem icon={Unlock} onSelect={async () => { if (await act("PATCH", `/api/surveys/${id}`, { status: "active" })) load(); }}>
              Снова принимать ответы
            </MenuItem>
          )}
          {survey.status !== "draft" && <MenuSeparator />}
          <MenuItem icon={Trash2} danger onSelect={async () => {
            if (!confirm(draft ? "Удалить черновик?" : "Удалить опрос вместе со всеми ответами?")) return;
            if (await act("DELETE", `/api/surveys/${id}`)) router.push("/surveys");
          }}>
            Удалить
          </MenuItem>
        </Menu>
      </div>

      {error && <p className="text-[12.5px] text-red-600">{error}</p>}

      <div className="flex rounded-xl bg-black/[0.04] p-0.5 w-fit">
        <TabBtn active={tab === "edit"} onClick={() => setTab("edit")}><ListChecks className="h-3.5 w-3.5" />{draft ? "Конструктор" : "Вопросы"}</TabBtn>
        <TabBtn active={tab === "results"} onClick={() => { setTab("results"); loadResults(); }}>
          <BarChart3 className="h-3.5 w-3.5" />Результаты{results?.stats.started ? <span className="ml-1 rounded-full bg-[#111] text-white px-1.5 text-[10.5px] leading-4">{results.stats.started}</span> : null}
        </TabBtn>
      </div>

      {tab === "edit" && (draft
        ? <SurveyEditor key={survey.id} survey={survey} onSaved={load} onSent={async () => { await load(); loadResults(); setTab("results"); }} />
        : <SentQuestions survey={survey} onSaved={load} />)}

      {tab === "results" && (results
        ? <SurveyResults data={results} onSummary={(summary, at) => setResults(r => (r ? { ...r, survey: { ...r.survey, aiSummary: summary, aiSummaryAt: at } } : r))} />
        : <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-[#86868b]" /></div>)}
    </div>
  );
}

function TabBtn({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className={cn("h-8 px-3 rounded-lg text-[12.5px] inline-flex items-center gap-1.5 transition-colors", active ? "bg-white shadow-sm text-[#111] font-medium" : "text-[#545458] hover:text-[#111]")}>
      {children}
    </button>
  );
}

/** Отправленный опрос: вопросы только для чтения — можно поменять лишь сообщение в конце */
function SentQuestions({ survey, onSaved }: { survey: Survey; onSaved: () => void }) {
  const [thanks, setThanks] = useState(survey.thanks);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(0);
  const save = async () => {
    setSaving(true);
    await fetch(`/api/surveys/${survey.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ thanks }) });
    setSaving(false); onSaved();
  };
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-2.5 min-w-0">
        <p className="text-[12px] text-[#6e6e73] px-1">Опрос отправлен — вопросы не меняются, чтобы ответы не перепутались. Нужен другой вопрос — создайте новый опрос.</p>
        {survey.intro && <div className="surface p-4 text-[13px] text-[#333] whitespace-pre-wrap">{survey.intro}</div>}
        {survey.questions.map((q, i) => (
          <button key={q.id} onClick={() => setPreview(i)} className={cn("surface w-full text-left p-3.5 flex gap-3", preview === i && "ring-2 ring-black/10")}>
            <span className="h-6 w-6 shrink-0 rounded-full bg-black/[0.06] text-[11.5px] font-semibold flex items-center justify-center">{i + 1}</span>
            <span className="min-w-0">
              <span className="block text-[13.5px] text-[#111]">{q.text}</span>
              <span className="block text-[11.5px] text-[#6e6e73] mt-0.5">
                {QUESTION_KINDS.find(k => k.key === q.kind)?.label}
                {q.options.length > 0 && q.kind !== "rating" && q.kind !== "text" && ` · ${q.options.join(" / ")}`}
                {q.allowOther && " · «Другое»"}{q.optional && " · можно пропустить"}
              </span>
            </span>
          </button>
        ))}
        <div className="surface p-4 space-y-2">
          <label className="text-[11px] font-medium text-[#636366] block">Сообщение в конце</label>
          <Textarea value={thanks} onChange={e => setThanks(e.target.value)} rows={2} className="min-h-[52px]" />
          <div className="flex justify-end"><Button size="sm" onClick={save} disabled={saving || thanks === survey.thanks}>{saving ? "Сохраняем…" : "Сохранить"}</Button></div>
        </div>
      </div>
      {survey.questions[preview] && (
        <aside className="lg:sticky lg:top-4 self-start">
          <TelegramPreview survey={survey} q={survey.questions[preview]} index={preview} total={survey.questions.length} />
        </aside>
      )}
    </div>
  );
}
