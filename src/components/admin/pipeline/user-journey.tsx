"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Route, Check, LogOut, Undo2, SquareKanban } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { todayDayInput, toDayInput } from "@/lib/msk";
import { fmtDate, reasonOf, useNow } from "./types";
import { ResidentGroups } from "@/components/admin/resident-groups";
import { notify } from "@/components/ui/feedback";

interface Task { id: string; title: string; dueAt: string | null; doneAt: string | null; forWhom: string; kind: string; sentAt: string | null }
interface Props {
  userId: string;
  stage: string;
  onboardingUntil: string | null;
  assignee: { id: string; name: string } | null;
  memberships: Array<{ id: string; from: string; to: string | null; group: { id: string; name: string; kind?: string } }>;
  tasks: Task[];
  leftAt: string | null; leftReason: string | null; leftNote: string;
  hasTelegram: boolean;
  onChanged: () => void;
}

const STAGES = [
  { key: "onboarding", label: "Внедрение", tone: "bg-teal-50 text-teal-700" },
  { key: "active", label: "В клубе", tone: "bg-emerald-50 text-emerald-700" },
  { key: "left", label: "Вышел", tone: "bg-black/5 text-[#636366]" },
];

/** Один вид у всех полей блока: подпись сверху, контрол под ней */
const SELECT = "w-full h-8 rounded-lg border border-black/10 bg-white/80 px-2 text-[13px] text-[#111] hover:bg-white disabled:opacity-60";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] uppercase tracking-wide text-[#86868b] font-medium mb-1">{label}</p>
      {children}
    </div>
  );
}

/**
 * Путь резидента в клубе — блок карточки. Этап, ответственный, группа,
 * внедрение с задачами. Изменения сохраняются сразу, без отдельного режима.
 */
export function UserJourney(p: Props) {
  const [groups, setGroups] = useState<Array<{ id: string; name: string; kind: string }>>([]);
  const [staff, setStaff] = useState<Array<{ id: string; name: string }>>([]);
  const [reasons, setReasons] = useState<Array<{ id: string; label: string }>>([]);
  const [leaving, setLeaving] = useState(false);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  /** Когда вышел на самом деле — по умолчанию сегодня, можно задним числом */
  const [leftOn, setLeftOn] = useState(() => todayDayInput());
  /** Правка даты у уже вышедшего: пусто — не правим, иначе значение поля */
  const [editLeftOn, setEditLeftOn] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const now = useNow();

  const loadRefs = useCallback(() => Promise.all([fetch("/api/club-groups"), fetch("/api/staff"), fetch("/api/reasons")]).then(async ([g, s, r]) => {
    if (g.ok) setGroups(((await g.json()).groups as Array<{ id: string; name: string; kind: string; isActive: boolean }>).filter(x => x.isActive));
    if (s.ok) setStaff(await s.json());
    if (r.ok) setReasons(((await r.json()) as Array<{ id: string; label: string; scope: string; isActive: boolean }>).filter(x => x.scope === "leave" && x.isActive));
  }), []);
  useEffect(() => { loadRefs().catch(() => notify("Не удалось загрузить группы и сотрудников. Обновите карточку.")); }, [loadRefs]);

  const post = async (url: string, body: unknown) => {
    setBusy(true);
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) { notify(await reasonOf(r)); return false; }
    p.onChanged(); return true;
  };
  const move = (to: string, extra: Record<string, unknown> = {}) => post("/api/pipeline/move", { kind: "user", id: p.userId, to, ...extra });

  /** Уточнить дату выхода у того, кто уже вышел — та же ручка, что у формы карточки */
  const saveLeftOn = async () => {
    if (!editLeftOn) return;
    setBusy(true);
    const r = await fetch(`/api/users/${p.userId}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ leftAt: editLeftOn }),
    });
    setBusy(false);
    if (!r.ok) { notify(await reasonOf(r)); return; }
    setEditLeftOn(null);
    p.onChanged();
  };

  const onboardingTasks = p.tasks.filter(t => t.kind === "onboarding");
  const done = onboardingTasks.filter(t => t.doneAt).length;
  const left = p.onboardingUntil ? Math.ceil((new Date(p.onboardingUntil).getTime() - now) / 86_400_000) : null;
  const stage = STAGES.find(s => s.key === p.stage) ?? STAGES[1];
  const currentGroups = p.memberships.filter(m => !m.to).map(m => m.group);

  return (
    <div className="surface p-4 sm:p-5 space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap pb-3 border-b border-black/[0.06]">
        <div className="flex items-center gap-2">
          <Route className="h-4 w-4 text-[#86868b]" />
          <p className="text-[13px] font-semibold text-[#1d1d1f]">Путь в клубе</p>
          <span className={cn("text-[11px] font-semibold px-2 py-0.5 rounded-full", stage.tone)}>{stage.label}</span>
        </div>
        <div className="flex items-center gap-1">
          <Link href={`/pipeline?card=user:${p.userId}`} className="inline-flex items-center gap-1 h-7 px-2 rounded-lg text-[12px] text-[#636366] hover:text-[#111] hover:bg-black/[0.04]"><SquareKanban className="h-3.5 w-3.5" />На доске</Link>
          {p.stage === "left"
            ? <Button size="sm" variant="outline" disabled={busy} onClick={() => move("active")} className="h-7"><Undo2 className="h-3.5 w-3.5" />Вернуть в клуб</Button>
            : <Button size="sm" variant="ghost" disabled={busy} onClick={() => setLeaving(true)} className="h-7 text-[#6e6e73] hover:text-red-600"><LogOut className="h-3.5 w-3.5" />Вышел из клуба</Button>}
        </div>
      </div>

      {p.stage === "left" && (
        <div className="rounded-[10px] bg-black/[0.04] px-3 py-2 text-[13px] text-[#3f3f44]">
          {editLeftOn === null ? (
            <div className="flex items-baseline gap-2 flex-wrap">
              <span>Вышел {fmtDate(p.leftAt)}{p.leftReason ? ` — ${p.leftReason}` : ""}{p.leftNote ? `. ${p.leftNote}` : ""}</span>
              {/* Дату выхода часто узнают позже — правится здесь же, задним числом */}
              <button type="button" disabled={busy} onClick={() => setEditLeftOn(toDayInput(p.leftAt) || todayDayInput())}
                className="text-[12px] text-[#636366] hover:text-[#111] underline underline-offset-2">изменить дату</button>
            </div>
          ) : (
            <div className="flex items-center gap-2 flex-wrap">
              <span>Дата выхода</span>
              <Input type="date" value={editLeftOn} max={todayDayInput()} onChange={e => setEditLeftOn(e.target.value)}
                aria-label="Дата выхода из клуба" className="h-8 w-auto text-[13px]" />
              <Button size="sm" disabled={busy || !editLeftOn} onClick={saveLeftOn} className="h-8"><Check className="h-3.5 w-3.5" />Сохранить</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditLeftOn(null)} className="h-8">Отмена</Button>
            </div>
          )}
        </div>
      )}

      {/* Три поля одной линией: этап — первым, это главное решение по человеку */}
      <div className="grid sm:grid-cols-3 gap-x-3 gap-y-2.5">
        <Field label="Этап">
          <select aria-label="Этап в клубе" className={SELECT} value={p.stage} disabled={busy}
            onChange={e => e.target.value === "left" ? setLeaving(true) : move(e.target.value)}>
            {STAGES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </Field>

        <Field label="Ответственный">
          <select aria-label="Ответственный" className={SELECT} value={p.assignee?.id ?? ""} disabled={busy}
            onChange={e => post("/api/pipeline/assign", { kind: "user", id: p.userId, assigneeId: e.target.value || null })}>
            <option value="">— не назначен</option>
            {p.assignee && !staff.some(a => a.id === p.assignee?.id) && <option value={p.assignee.id}>{p.assignee.name}</option>}
            {staff.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          {staff.length === 0 && <p className="mt-1 text-[11px] text-amber-700">Сотрудников нет — отметьте карточки галочкой «Сотрудник клуба»</p>}
        </Field>

        <Field label="Группы">
          <ResidentGroups userId={p.userId} groups={groups} selected={currentGroups} onChanged={p.onChanged} compact />
          {p.memberships.filter(m => m.to).length > 0 && (
            <p className="mt-1 text-[11px] text-[#86868b] truncate" title={p.memberships.filter(m => m.to).map(m => m.group.name).join(", ")}>
              раньше: {p.memberships.filter(m => m.to).map(m => m.group.name).join(", ")}
            </p>
          )}
        </Field>
      </div>

      {(p.stage === "onboarding" || onboardingTasks.length > 0) && (
        <div className="space-y-2 pt-3 border-t border-black/[0.06]">
          <div className="flex items-center gap-3">
            <p className="text-[11px] font-medium uppercase tracking-wide text-[#86868b]">Внедрение</p>
            <div className="flex-1 h-1.5 rounded-full bg-black/[0.06] overflow-hidden">
              <div className="h-full bg-teal-500 transition-all" style={{ width: onboardingTasks.length ? `${(done / onboardingTasks.length) * 100}%` : "0%" }} />
            </div>
            <span className="text-[11px] text-[#545458] shrink-0 tabular-nums">
              {done}/{onboardingTasks.length}{p.stage === "onboarding" && left !== null ? ` · ${left > 0 ? `ещё ${left} дн.` : "срок вышел"}` : ""}
            </span>
          </div>
          <ul className="grid sm:grid-cols-2 gap-x-4 gap-y-1">
            {onboardingTasks.map(t => {
              const overdue = t.dueAt && !t.doneAt && new Date(t.dueAt).getTime() < now;
              return (
                <li key={t.id} className="flex items-start gap-2 text-[13px]">
                  <button
                    disabled={busy || t.forWhom === "resident"}
                    onClick={async () => { await fetch(`/api/tasks/${t.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ done: !t.doneAt }) }); p.onChanged(); }}
                    className={cn("mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0", t.doneAt ? "bg-[#111] border-[#111] text-white" : "border-black/20 bg-white", t.forWhom === "resident" && "opacity-60")}>
                    {t.doneAt && <Check className="h-3 w-3" />}
                  </button>
                  <div className="min-w-0">
                    <p className={cn("leading-tight", t.doneAt ? "line-through text-[#86868b]" : "text-[#333]")}>{t.title}</p>
                    <p className={cn("text-[11px]", overdue ? "text-red-600" : "text-[#86868b]")}>
                      {t.forWhom === "resident" ? (t.sentAt ? `бот написал ${fmtDate(t.sentAt)}` : "бот напишет сам") : "менеджеру"}{t.dueAt && ` · ${fmtDate(t.dueAt)}`}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}


      <Modal open={leaving} onClose={() => setLeaving(false)} title="Выход из клуба">
        <div className="space-y-3">
          <p className="text-[13px] text-[#3f3f44]">Доступ к боту закроется, из группы резидент выйдет, открытые задачи снимутся. История останется, вернуть можно одной кнопкой.</p>
          <div className="flex flex-wrap gap-1.5">
            {reasons.map(r => (
              <button key={r.id} type="button" onClick={() => setReason(r.label)}
                className={`px-2.5 py-1 rounded-full text-[12px] border transition-colors ${reason === r.label ? "bg-[#111] text-white border-[#111]" : "bg-white/70 text-[#3f3f44] border-black/10 hover:bg-white"}`}>
                {r.label}
              </button>
            ))}
          </div>
          <div>
            <label className="text-[11px] text-[#636366] block mb-1">Дата выхода</label>
            <Input type="date" value={leftOn} max={todayDayInput()} onChange={e => setLeftOn(e.target.value)}
              aria-label="Дата выхода из клуба" className="h-9 w-auto text-[13px]" />
            <p className="text-[11px] text-[#86868b] mt-1">Если человек ушёл раньше, чем это отметили, — укажите настоящую дату.</p>
          </div>
          <Textarea rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="Заметка" className="text-[13px]" />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setLeaving(false)}>Отменить</Button>
            <Button size="sm" variant="destructive" disabled={busy || !reason || !leftOn} onClick={async () => { if (await move("left", { reason, note, leftAt: leftOn })) { setLeaving(false); setReason(""); setNote(""); setLeftOn(todayDayInput()); } }}>Подтвердить выход</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
