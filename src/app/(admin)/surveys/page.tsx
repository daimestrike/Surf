"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ClipboardList, Plus, Loader2, CalendarDays, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { PageHelp } from "@/components/ui/page-help";
import { NativeSelect } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";
import { SURVEY_STATUS } from "@/lib/survey-core";

interface Row {
  id: string; title: string; status: string; createdAt: string; sentAt: string | null;
  event: { id: string; title: string; date: string } | null;
  _count: { questions: number }; sent: number; answered: number; completed: number;
}
interface EventOption { id: string; title: string; date: string }

const day = (iso: string) => new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Moscow" });

/**
 * Опросы в клубном боте: обратная связь после мероприятий, сбор мнений.
 * Список — с откликом по каждому; в опрос — конструктор и результаты
 */
export default function SurveysPage() {
  const router = useRouter();
  const params = useSearchParams();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [events, setEvents] = useState<EventOption[]>([]);
  // ?new=1&eventId= — пришли из мероприятия или по отсылке из задачи
  const [creating, setCreating] = useState(params.get("new") === "1");
  const [eventId, setEventId] = useState(params.get("eventId") ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/surveys").then(r => (r.ok ? r.json() : [])).then(setRows).catch(() => setRows([]));
    fetch("/api/events?includeArchived=1").then(r => (r.ok ? r.json() : []))
      .then((list: EventOption[]) => setEvents(list.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 60))).catch(() => {});
  }, []);

  const create = async () => {
    setBusy(true); setError("");
    const r = await fetch("/api/surveys", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ eventId: eventId || undefined }) });
    const d = await r.json().catch(() => null);
    setBusy(false);
    if (!r.ok) { setError(d?.error ?? `HTTP ${r.status}`); return; }
    router.push(`/surveys/${d.id}`);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ClipboardList className="h-5 w-5 text-[#111]" />
          <h1 className="font-heading font-bold text-[22px] text-[#111] tracking-[-0.02em]">Опросы</h1>
          <PageHelp title="Опросы" description="Опросы в клубном боте: резиденты отвечают кнопками или текстом, результаты — здесь." sections={HELP} />
        </div>
        <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" />Новый опрос</Button>
      </div>

      {rows === null ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-[#86868b]" /></div>
      ) : rows.length === 0 ? (
        <div className="surface flex flex-col items-center py-14 px-6 text-center">
          <ClipboardList className="h-9 w-9 text-[#a1a1a6] mb-3" />
          <p className="text-[14px] font-medium text-[#111]">Опросов пока нет</p>
          <p className="text-[12.5px] text-[#6e6e73] mt-1 max-w-md">Например, после мероприятия: «Как вам встреча?» — оценка кнопками 1–5, что понравилось, что улучшить. ИИ поможет составить вопросы.</p>
          <Button className="mt-4" onClick={() => setCreating(true)}><Plus className="h-4 w-4" />Создать первый опрос</Button>
        </div>
      ) : (
        <div className="surface overflow-hidden divide-y divide-black/[0.05]">
          {rows.map(s => {
            const st = SURVEY_STATUS[s.status] ?? SURVEY_STATUS.draft;
            const rate = s.sent ? Math.round((s.completed / s.sent) * 100) : 0;
            return (
              <Link key={s.id} href={`/surveys/${s.id}`} className="flex items-center gap-4 px-4 py-3 hover:bg-black/[0.02]">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-[13.5px] font-medium text-[#111] truncate">{s.title}</p>
                    <span className={cn("rounded-full px-2 py-0.5 text-[10.5px] font-medium", st.tone)}>{st.label}</span>
                  </div>
                  <p className="text-[11.5px] text-[#6e6e73] mt-0.5 flex items-center gap-1.5 flex-wrap">
                    {s.event && <span className="inline-flex items-center gap-1"><CalendarDays className="h-3 w-3" />{s.event.title}</span>}
                    <span>{s._count.questions} вопр.</span>
                    <span>{s.sentAt ? `отправлен ${day(s.sentAt)}` : `создан ${day(s.createdAt)}`}</span>
                  </p>
                </div>
                {s.status !== "draft" && (
                  <div className="hidden sm:flex items-center gap-5 text-right shrink-0">
                    <div><p className="text-[15px] font-semibold tabular-nums">{s.sent}</p><p className="text-[10.5px] text-[#6e6e73]">получили</p></div>
                    <div><p className="text-[15px] font-semibold tabular-nums">{s.answered}</p><p className="text-[10.5px] text-[#6e6e73]">ответили</p></div>
                    <div className="w-24">
                      <div className="h-1.5 rounded-full bg-black/[0.06] overflow-hidden"><div className="h-full bg-emerald-500" style={{ width: `${rate}%` }} /></div>
                      <p className="text-[10.5px] text-[#6e6e73] mt-1">{rate}% прошли</p>
                    </div>
                  </div>
                )}
                <ChevronRight className="h-4 w-4 text-[#a1a1a6] shrink-0" />
              </Link>
            );
          })}
        </div>
      )}

      <Modal open={creating} onClose={() => setCreating(false)} title="Новый опрос">
        <div className="space-y-3">
          <div>
            <label className="text-[11px] font-medium text-[#636366] block mb-1">Про мероприятие — необязательно</label>
            <NativeSelect value={eventId} onChange={e => setEventId(e.target.value)} className="w-full">
              <option value="">Без мероприятия — общий опрос</option>
              {events.map(e => <option key={e.id} value={e.id}>{e.title} · {day(e.date)}</option>)}
            </NativeSelect>
            <p className="text-[11px] text-[#86868b] mt-1">С мероприятием опрос получат его участники — кто был записан и не отмечен «не пришёл».</p>
          </div>
          {error && <p className="text-[12px] text-red-600">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setCreating(false)}>Отмена</Button>
            <Button onClick={create} disabled={busy}>{busy ? "Создаём…" : "Создать"}</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

const HELP = [
  { icon: "📋", title: "Как это работает", body: "Вы составляете вопросы, выбираете, кому отправить, и жмёте «Отправить». Бот присылает вопросы по одному: на кнопки отвечают нажатием, на свободный вопрос — сообщением. Ответы сразу видны во вкладке «Результаты»." },
  { icon: "🔘", title: "Типы вопросов", body: "Один вариант, несколько вариантов (галочки и «Готово»), оценка 1–5 и свой ответ текстом. К кнопкам можно добавить «Другое — напишу сам», а вопрос сделать необязательным — появится «Пропустить»." },
  { icon: "🎯", title: "Кому", body: "Участникам мероприятия (связь с мероприятием), всем в клубе, платящим, группе или выбранным людям. Перед отправкой видно, сколько человек получат." },
  { icon: "✨", title: "ИИ", body: "Опишите, что хотите узнать, — ИИ предложит вопросы и варианты ответов. В результатах — «Выводы ИИ»: что нравится, что нет, что повторяется в свободных ответах и что сделать." },
  { icon: "📊", title: "Результаты", body: "Сколько получили, ответили и прошли до конца; распределение по каждому вопросу, средняя оценка, все свободные ответы, таблица «кто как ответил» и выгрузка в Excel. Анонимный опрос имён не показывает." },
];
