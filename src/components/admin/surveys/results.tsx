"use client";

import { useState } from "react";
import Link from "next/link";
import { Download, Sparkles, Loader2, Star, MessageSquareText, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { matchesQuery } from "@/lib/task-refs";
import type { QuestionStats } from "@/lib/survey-core";
import { plural } from "./editor";

export interface Results {
  survey: { id: string; title: string; status: string; anonymous: boolean; sentAt: string | null; aiSummary: string; aiSummaryAt: string | null };
  event: { id: string; title: string; date: string } | null;
  stats: { sent: number; delivered: number; failed: number; started: number; completed: number; completionRate: number; responseRate: number; perQuestion: QuestionStats[] };
  questions: Array<{ id: string; text: string; kind: string }>;
  people: Array<{ id: string; who: string; userId: string | null; status: string; sentAt: string | null; completedAt: string | null; error: string; answers: Record<string, string> }>;
}

const PERSON_STATUS: Record<string, { label: string; tone: string }> = {
  sent: { label: "не ответил", tone: "text-[#6e6e73]" },
  started: { label: "отвечает", tone: "text-blue-700" },
  completed: { label: "прошёл", tone: "text-emerald-700" },
  failed: { label: "не доставлено", tone: "text-red-600" },
};

const when = (iso: string) => new Date(iso).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });

/** Аналитика опроса: отклик, ответы по вопросам, выводы ИИ и кто как ответил */
export function SurveyResults({ data, onSummary }: { data: Results; onSummary: (summary: string, at: string) => void }) {
  const { stats, survey } = data;
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  const [peopleFilter, setPeopleFilter] = useState<"all" | "completed" | "waiting" | "failed">("all");
  const [q, setQ] = useState("");

  const runAi = async () => {
    setAiBusy(true); setAiError("");
    const r = await fetch(`/api/surveys/${survey.id}/insights`, { method: "POST" });
    const d = await r.json().catch(() => null);
    setAiBusy(false);
    if (!r.ok) { setAiError(d?.error ?? `HTTP ${r.status}`); return; }
    onSummary(d.summary, d.at);
  };

  const people = data.people.filter(p =>
    (peopleFilter === "all" || (peopleFilter === "completed" ? p.status === "completed" : peopleFilter === "failed" ? p.status === "failed" : p.status === "sent" || p.status === "started"))
    && (!q.trim() || matchesQuery(p.who, q)));

  if (!stats.sent) {
    return <div className="surface py-14 text-center text-[13px] text-[#6e6e73]">Опрос ещё никому не отправлен — результаты появятся после отправки.</div>;
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Tile value={stats.delivered} label="получили" sub={stats.failed ? `${stats.failed} не доставлено` : undefined} />
        <Tile value={stats.started} label="ответили" sub={`${stats.responseRate}% отклик`} />
        <Tile value={stats.completed} label="прошли до конца" sub={`${stats.completionRate}% от получивших`} accent />
        <Tile value={Math.max(0, stats.delivered - stats.started)} label="молчат" sub="не нажали ни одной кнопки" />
      </div>

      {/* Выводы ИИ */}
      <section className="surface p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[13px] font-semibold text-[#111] flex items-center gap-1.5"><Sparkles className="h-4 w-4 text-violet-600" />Выводы ИИ</h2>
          <Button size="sm" variant={survey.aiSummary ? "outline" : "default"} onClick={runAi} disabled={aiBusy || !stats.started}>
            {aiBusy ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />Анализируем…</> : survey.aiSummary ? "Обновить" : "Проанализировать ответы"}
          </Button>
        </div>
        {aiError && <p className="text-[12px] text-red-600 mt-2">{aiError}</p>}
        {survey.aiSummary ? (
          <>
            <p className="mt-3 text-[13px] leading-relaxed text-[#222] whitespace-pre-wrap">{survey.aiSummary}</p>
            {survey.aiSummaryAt && <p className="mt-2 text-[11px] text-[#86868b]">Сделано {when(survey.aiSummaryAt)} · по ответам на тот момент</p>}
          </>
        ) : (
          <p className="mt-2 text-[12.5px] text-[#6e6e73]">{stats.started ? "ИИ прочитает все ответы и свободные комментарии и коротко скажет: что нравится, что нет, что повторяется и что сделать." : "Появится, когда кто-нибудь ответит."}</p>
        )}
      </section>

      {/* По вопросам */}
      <div className="space-y-3">
        {stats.perQuestion.map((qs, i) => <QuestionBlock key={qs.id} q={qs} index={i} anonymous={survey.anonymous} people={data.people} />)}
      </div>

      {/* Кто как ответил */}
      <section className="surface overflow-hidden">
        <div className="flex items-center gap-2 flex-wrap px-4 py-3 border-b border-black/[0.05]">
          <h2 className="text-[13px] font-semibold text-[#111] flex items-center gap-1.5 mr-auto"><Users className="h-4 w-4" />{survey.anonymous ? "Ответы" : "Кто как ответил"}</h2>
          <div className="flex rounded-lg bg-black/[0.04] p-0.5">
            {([["all", "Все"], ["completed", "Прошли"], ["waiting", "Ждём"], ["failed", "Не дошло"]] as const).map(([k, l]) => (
              <button key={k} onClick={() => setPeopleFilter(k)} className={cn("px-2.5 h-7 rounded-md text-[12px]", peopleFilter === k ? "bg-white shadow-sm text-[#111]" : "text-[#545458]")}>{l}</button>
            ))}
          </div>
          {!survey.anonymous && <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Поиск" className="h-8 w-36" />}
          <a href={`/api/surveys/${survey.id}/export`} className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-[12px] text-[#333] border border-black/10 bg-white/80 hover:bg-white">
            <Download className="h-3.5 w-3.5" />Excel
          </a>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="text-left text-[11px] text-[#6e6e73]">
                <th className="px-4 py-2 font-medium whitespace-nowrap">{survey.anonymous ? "Участник" : "Резидент"}</th>
                <th className="px-3 py-2 font-medium">Статус</th>
                {data.questions.map((qq, i) => <th key={qq.id} className="px-3 py-2 font-medium min-w-[140px]" title={qq.text}>{i + 1}. {qq.text.length > 28 ? `${qq.text.slice(0, 28)}…` : qq.text}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.04]">
              {people.map(p => {
                const st = PERSON_STATUS[p.status] ?? PERSON_STATUS.sent;
                return (
                  <tr key={p.id} className="align-top">
                    <td className="px-4 py-2 whitespace-nowrap">
                      {p.userId ? <Link href={`/users/${p.userId}?from=${encodeURIComponent(`/surveys/${survey.id}`)}`} className="text-[#111] hover:underline">{p.who}</Link> : <span className="text-[#333]">{p.who}</span>}
                    </td>
                    <td className={cn("px-3 py-2 whitespace-nowrap", st.tone)} title={p.error || undefined}>
                      {st.label}
                      {p.completedAt && <span className="block text-[10.5px] text-[#86868b]">{when(p.completedAt)}</span>}
                    </td>
                    {data.questions.map(qq => <td key={qq.id} className="px-3 py-2 text-[#333] max-w-[260px]">{p.answers[qq.id] || <span className="text-[#a1a1a6]">—</span>}</td>)}
                  </tr>
                );
              })}
              {!people.length && <tr><td colSpan={data.questions.length + 2} className="px-4 py-6 text-center text-[#6e6e73]">Никого</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Tile({ value, label, sub, accent }: { value: number; label: string; sub?: string; accent?: boolean }) {
  return (
    <div className="surface px-4 py-3">
      <p className={cn("text-[24px] font-semibold tabular-nums leading-none", accent && "text-emerald-700")}>{value}</p>
      <p className="text-[12px] text-[#333] mt-1.5">{label}</p>
      {sub && <p className="text-[11px] text-[#6e6e73] mt-0.5">{sub}</p>}
    </div>
  );
}

function QuestionBlock({ q, index, anonymous, people }: { q: QuestionStats; index: number; anonymous: boolean; people: Results["people"] }) {
  const [showAll, setShowAll] = useState(false);
  const max = Math.max(1, ...q.options.map(o => o.count));
  const texts = showAll ? q.texts : q.texts.slice(0, 6);
  const userOf = new Map(people.map(p => [p.id, p.userId]));
  return (
    <section className="surface p-4">
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-[13.5px] font-medium text-[#111]"><span className="text-[#86868b] mr-1">{index + 1}.</span>{q.text}</h3>
        <span className="shrink-0 text-[11.5px] text-[#6e6e73]">{q.answered} {plural(q.answered, "ответ", "ответа", "ответов")}</span>
      </div>

      {q.kind === "rating" && (
        <div className="mt-5 flex items-end gap-4">
          <div className="text-center">
            <p className="text-[30px] font-semibold tabular-nums leading-none">{q.ratingAvg ?? "—"}</p>
            <p className="text-[11px] text-[#6e6e73] mt-1 flex items-center gap-0.5 justify-center"><Star className="h-3 w-3 fill-amber-400 text-amber-400" />из 5</p>
          </div>
          <div className="flex-1 flex gap-1.5">
            {q.options.map(o => (
              <div key={o.label} className="flex-1 flex flex-col items-center gap-1" title={`${o.count} · ${o.pct}%`}>
                {/* Высота столбика — от своей области, без подписей, иначе высокие сплющиваются */}
                <div className="relative h-16 w-full">
                  <div className={cn("absolute bottom-0 inset-x-0 rounded-md", Number(o.label) >= 4 ? "bg-emerald-500" : Number(o.label) === 3 ? "bg-amber-400" : "bg-red-400")}
                    style={{ height: `${Math.max(4, (o.count / max) * 100)}%`, opacity: o.count ? 1 : 0.2 }} />
                  {o.count > 0 && <span className="absolute inset-x-0 text-center text-[10.5px] text-[#6e6e73] tabular-nums" style={{ bottom: `calc(${(o.count / max) * 100}% + 2px)` }}>{o.count}</span>}
                </div>
                <span className="text-[11px] text-[#333]">{o.label}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {(q.kind === "single" || q.kind === "multi") && (
        <div className="mt-3 space-y-1.5">
          {q.options.map(o => (
            <div key={o.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3">
              <div className="relative h-7 rounded-lg bg-black/[0.03] overflow-hidden">
                <div className="absolute inset-y-0 left-0 bg-[#111]/[0.09]" style={{ width: `${o.pct}%` }} />
                <span className="relative px-2.5 leading-7 text-[12.5px] text-[#222] truncate block">{o.label}</span>
              </div>
              <span className="text-[12px] tabular-nums text-[#333] w-16 text-right">{o.count} · {o.pct}%</span>
            </div>
          ))}
          {q.kind === "multi" && <p className="text-[11px] text-[#86868b]">Можно было выбрать несколько — проценты от ответивших</p>}
        </div>
      )}

      {q.texts.length > 0 && (
        <div className="mt-3">
          <p className="text-[11.5px] text-[#6e6e73] mb-1.5 flex items-center gap-1"><MessageSquareText className="h-3.5 w-3.5" />{q.kind === "text" ? "Ответы" : "Свои варианты («Другое»)"} · {q.texts.length}</p>
          <ul className="space-y-1.5">
            {texts.map((t, k) => {
              const uid = anonymous ? null : userOf.get(t.responseId);
              return (
                <li key={k} className="rounded-xl bg-black/[0.03] px-3 py-2">
                  <p className="text-[13px] text-[#222] whitespace-pre-wrap break-words">{t.value}</p>
                  <p className="text-[10.5px] text-[#86868b] mt-0.5">
                    {uid ? <Link href={`/users/${uid}`} className="hover:underline">{t.who}</Link> : t.who} · {when(t.at)}
                  </p>
                </li>
              );
            })}
          </ul>
          {q.texts.length > 6 && <button onClick={() => setShowAll(v => !v)} className="mt-1.5 text-[12px] text-[#545458] hover:text-[#111]">{showAll ? "Свернуть" : `Показать все ${q.texts.length}`}</button>}
        </div>
      )}
      {q.kind === "text" && !q.texts.length && <p className="mt-2 text-[12.5px] text-[#86868b]">Пока никто не написал</p>}
    </section>
  );
}
