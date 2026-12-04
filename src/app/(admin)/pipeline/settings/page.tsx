"use client";

import { useCallback, useEffect, useState } from "react";
import { EventReminderExclusions } from "@/components/admin/event-reminder-exclusions";
import Link from "next/link";
import { ArrowLeft, Plus, Trash2, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { reasonOf } from "@/components/admin/pipeline/types";
import { notify, undoable } from "@/components/ui/feedback";

interface Reason { id: string; scope: string; label: string; isActive: boolean }
interface Step { id: string; title: string; dayOffset: number; forWhom: string; message: string; isActive: boolean }
interface Settings { remindResidentsAboutPayment: boolean; paymentReminderDays: string; remindGroupMeetings: boolean; remindEventParticipants: boolean; membershipDigest: boolean; onboardingDays: number; clubRequisites: string }
interface Column {
  key: string; label: string; defaultLabel: string; hint: string; side: "lead" | "user";
  notifyResident: boolean; notifyStaff: boolean; canNotify: boolean;
}

/** Справочники и автоматика воронки: причины, шаги внедрения, напоминания */
export default function PipelineSettingsPage() {
  const [reasons, setReasons] = useState<Reason[]>([]);
  const [steps, setSteps] = useState<Step[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [columns, setColumns] = useState<Column[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const [r, s, st, c] = await Promise.all([
      fetch("/api/reasons"), fetch("/api/onboarding-steps"), fetch("/api/pipeline/settings"), fetch("/api/pipeline/columns"),
    ]);
    if (r.ok) setReasons(await r.json());
    if (s.ok) setSteps(await s.json());
    if (st.ok) setSettings(await st.json());
    if (c.ok) setColumns(await c.json());
  }, []);

  /** Одна колонка — одним запросом: название или галочка */
  const saveColumn = async (key: string, patch: Partial<Pick<Column, "label" | "notifyResident" | "notifyStaff">>) => {
    const r = await json("PUT", "/api/pipeline/columns", { key, ...patch });
    if (!r.ok) { notify(await reasonOf(r)); return; }
    load();
  };
  useEffect(() => { load(); }, [load]);

  const json = (method: string, url: string, body?: unknown) =>
    fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

  const saveSettings = async (patch: Partial<Omit<Settings, "paymentReminderDays">> & { paymentReminderDays?: string }) => {
    setSaving(true);
    const body: Record<string, unknown> = { ...patch };
    if (typeof patch.paymentReminderDays === "string") {
      body.paymentReminderDays = patch.paymentReminderDays.split(/[,\s]+/).map(Number).filter(n => !isNaN(n));
    }
    const r = await json("PATCH", "/api/pipeline/settings", body);
    setSaving(false);
    if (!r.ok) { notify(await reasonOf(r)); return; }
    setSettings(await r.json());
  };

  const days = (() => { try { return (JSON.parse(settings?.paymentReminderDays ?? "[]") as number[]).join(", "); } catch { return ""; } })();

  return (
    <div className="space-y-5 max-w-3xl">
      <div className="flex items-center gap-3">
        <Link href="/pipeline" className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-black/[0.05]"><ArrowLeft className="h-4 w-4" /></Link>
        <h1 className="page-title">Настройки воронки</h1>
      </div>

      {/*
        Стадии воронки. Набор и порядок заданы кодом — это логика. Здесь то,
        что решает менеджер: как стадия называется и кому бот пишет при
        попадании в неё. «Встреча с основателями» резиденту по умолчанию не
        показывается: это внутренняя кухня, а не событие для человека.
      */}
      {columns.length > 0 && (
        <section className="surface p-4 space-y-3">
          <div>
            <h2 className="text-[13px] font-semibold text-[#111]">Стадии воронки</h2>
            <p className="text-[12px] text-[#6e6e73] mt-0.5">
              Название видно на канбане и в уведомлениях. Галочки — кому бот пишет, когда карточка попадает в стадию.
            </p>
          </div>

          <div className="rounded-xl border border-black/[0.07] divide-y divide-black/[0.05]">
            <div className="grid grid-cols-[1fr_auto_auto] gap-3 px-3 py-1.5 text-[11px] uppercase tracking-wide text-[#86868b] font-medium">
              <span>Стадия</span><span className="w-[92px] text-center">резиденту</span><span className="w-[92px] text-center">сотруднику</span>
            </div>
            {columns.map(c => (
              <ColumnRow key={c.key} column={c} onSave={patch => saveColumn(c.key, patch)} />
            ))}
          </div>
        </section>
      )}

      {settings && (
        <section className="surface p-4 space-y-3">
          <h2 className="text-[13px] font-semibold text-[#111]">Автоматика</h2>
          <Toggle
            checked={settings.remindResidentsAboutPayment}
            onChange={v => saveSettings({ remindResidentsAboutPayment: v })}
            label="Напоминать резидентам об окончании членства в клубном боте"
            hint="Выключено по умолчанию: бот начнёт писать людям о деньгах."
          />
          <div className="flex items-center gap-3 pl-8">
            <span className="text-[12px] text-[#4a4a4f]">За сколько дней:</span>
            <Input defaultValue={days} onBlur={e => e.target.value !== days && saveSettings({ paymentReminderDays: e.target.value })} className="h-8 w-[120px] text-[13px]" placeholder="7, 3, 1" />
            <span className="text-[11px] text-[#86868b]">0 — в последний день</span>
          </div>
          <Toggle
            checked={settings.membershipDigest}
            onChange={v => saveSettings({ membershipDigest: v })}
            label="Утренняя сводка о продлениях менеджеру в бот"
            hint="В 10:00 — у кого заканчивается или уже закончилось членство, с кнопками «напомнить» и «продлено». Выключено: сроки и продления видно в панели."
          />
          <Toggle
            checked={settings.remindGroupMeetings}
            onChange={v => saveSettings({ remindGroupMeetings: v })}
            label="Напоминать составу группы о её встрече за день"
            hint="Встречи групп — мероприятия с выбранной группой, а также события внешнего календаря с тегом группы."
          />
          <Toggle
            checked={settings.remindEventParticipants}
            onChange={v => saveSettings({ remindEventParticipants: v })}
            label="Напоминать записавшимся о мероприятии"
            hint="Накануне в 18:10 — «завтра, во столько, там-то», и за два часа до начала. Только тем, чья запись подтверждена. Ниже можно выключить отдельным резидентам."
          />
          <EventReminderExclusions enabled={settings.remindEventParticipants} />
          <div className="flex items-center gap-3">
            <span className="text-[12px] text-[#4a4a4f]">Срок внедрения нового резидента:</span>
            <Input type="number" min={1} max={90} defaultValue={settings.onboardingDays} onBlur={e => +e.target.value !== settings.onboardingDays && saveSettings({ onboardingDays: +e.target.value })} className="h-8 w-[80px] text-[13px]" />
            <span className="text-[12px] text-[#4a4a4f]">дней</span>
          </div>
          <div className="space-y-1">
            <p className="text-[12px] text-[#4a4a4f]">Реквизиты клуба — для договоров и счетов</p>
            <Textarea rows={4} defaultValue={settings.clubRequisites} onBlur={e => e.target.value !== settings.clubRequisites && saveSettings({ clubRequisites: e.target.value })} className="text-[12px] font-mono" placeholder="ИП / ООО, ИНН, ОГРН, р/с, банк, БИК, адрес" />
          </div>
          {saving && <p className="text-[11px] text-[#86868b]">Сохраняем…</p>}
        </section>
      )}

      <section className="surface p-4 space-y-3">
        <div>
          <h2 className="text-[13px] font-semibold text-[#111]">Шаги внедрения</h2>
          <p className="text-[12px] text-[#636366]">При входе резидента из них заводятся задачи. Шаг «резиденту» бот отправит сам в назначенный день.</p>
        </div>
        <ul className="space-y-2">
          {steps.map(s => (
            <li key={s.id} className="flex items-start gap-2 rounded-[10px] bg-black/[0.03] px-3 py-2">
              <span className="text-[11px] text-[#6e6e73] w-[52px] shrink-0 pt-1">день {s.dayOffset}</span>
              <div className="flex-1 min-w-0 space-y-1">
                <Input defaultValue={s.title} onBlur={e => e.target.value !== s.title && json("PATCH", `/api/onboarding-steps/${s.id}`, { title: e.target.value }).then(load)} className="h-8 text-[13px]" />
                {s.forWhom === "resident" && (
                  <Textarea defaultValue={s.message} rows={2} onBlur={e => e.target.value !== s.message && json("PATCH", `/api/onboarding-steps/${s.id}`, { message: e.target.value }).then(load)} className="text-[12px]" placeholder="Текст, который бот отправит резиденту" />
                )}
              </div>
              <select value={s.forWhom} onChange={e => json("PATCH", `/api/onboarding-steps/${s.id}`, { forWhom: e.target.value }).then(load)} className="h-8 rounded-lg border border-black/10 bg-white/80 px-2 text-[12px]">
                <option value="manager">менеджеру</option>
                <option value="resident">резиденту</option>
              </select>
              <Input type="number" min={0} defaultValue={s.dayOffset} onBlur={e => +e.target.value !== s.dayOffset && json("PATCH", `/api/onboarding-steps/${s.id}`, { dayOffset: +e.target.value }).then(load)} className="h-8 w-[64px] text-[12px]" />
              <button onClick={() => undoable(`Шаг «${s.title}» удалён`, { url: `/api/onboarding-steps/${s.id}`, hide: () => setSteps(l => l.filter(x => x.id !== s.id)), restore: () => { void load(); } })} className="w-8 h-8 rounded-lg flex items-center justify-center text-[#86868b] hover:text-red-600 hover:bg-red-50"><Trash2 className="h-3.5 w-3.5" /></button>
            </li>
          ))}
        </ul>
        <AddRow placeholder="Новый шаг" onAdd={title => json("POST", "/api/onboarding-steps", { title, dayOffset: 0 }).then(load)} />
      </section>

      {(["reject", "leave"] as const).map(scope => (
        <section key={scope} className="surface p-4 space-y-3">
          <div>
            <h2 className="text-[13px] font-semibold text-[#111]">{scope === "reject" ? "Причины отказа" : "Причины выхода из клуба"}</h2>
            <p className="text-[12px] text-[#636366]">{scope === "reject" ? "Спрашиваются при переводе заявки в «Отказ»." : "Спрашиваются при выходе резидента. По ним строится статистика оттока."}</p>
          </div>
          <ul className="flex flex-wrap gap-1.5">
            {reasons.filter(r => r.scope === scope).map(r => (
              <li key={r.id} className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] ${r.isActive ? "bg-white/70 border-black/10 text-[#333]" : "bg-black/[0.03] border-transparent text-[#86868b] line-through"}`}>
                <button onClick={() => json("PATCH", `/api/reasons/${r.id}`, { isActive: !r.isActive }).then(load)} title={r.isActive ? "Скрыть" : "Вернуть"}>{r.label}</button>
                <button onClick={() => undoable(`Причина «${r.label}» удалена`, { url: `/api/reasons/${r.id}`, hide: () => setReasons(l => l.filter(x => x.id !== r.id)), restore: () => { void load(); } })} className="text-[#a1a1a6] hover:text-red-600"><Trash2 className="h-3 w-3" /></button>
              </li>
            ))}
          </ul>
          <AddRow placeholder="Новая причина" onAdd={label => json("POST", "/api/reasons", { scope, label }).then(load)} />
        </section>
      ))}
    </div>
  );
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex items-start gap-2.5 cursor-pointer">
      <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}
        className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${checked ? "bg-[#111] border-[#111] text-white" : "bg-white border-black/20"}`}>
        {checked && <Check className="h-3.5 w-3.5" />}
      </button>
      <span>
        <span className="text-[13px] text-[#111] block">{label}</span>
        {hint && <span className="text-[11px] text-[#6e6e73] block">{hint}</span>}
      </span>
    </label>
  );
}

function AddRow({ placeholder, onAdd }: { placeholder: string; onAdd: (v: string) => void }) {
  const [v, setV] = useState("");
  const submit = () => { if (v.trim()) { onAdd(v.trim()); setV(""); } };
  return (
    <div className="flex gap-1.5">
      <Input value={v} onChange={e => setV(e.target.value)} placeholder={placeholder} className="h-8 text-[13px]" onKeyDown={e => e.key === "Enter" && submit()} />
      <Button size="sm" variant="outline" onClick={submit} className="h-8"><Plus className="h-3.5 w-3.5" />Добавить</Button>
    </div>
  );
}


/**
 * Строка стадии: имя правится по месту и сохраняется по уходу с поля,
 * галочки — сразу. У вычисляемых стадий («истекает») переходов нет, и
 * оповещать там некого — галочки скрыты.
 */
function ColumnRow({ column, onSave }: {
  column: Column;
  onSave: (patch: Partial<Pick<Column, "label" | "notifyResident" | "notifyStaff">>) => void;
}) {
  const [label, setLabel] = useState(column.label);
  useEffect(() => { setLabel(column.label); }, [column.label]);
  const renamed = column.label !== column.defaultLabel;

  return (
    <div className="grid grid-cols-[1fr_auto_auto] gap-3 items-center px-3 py-2">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <Input
            value={label}
            onChange={e => setLabel(e.target.value)}
            onBlur={() => label.trim() !== column.label && onSave({ label })}
            onKeyDown={e => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            maxLength={40}
            className="h-8 text-[13px] max-w-[260px]"
          />
          {renamed && (
            <button
              onClick={() => onSave({ label: "" })}
              className="text-[11px] text-[#6e6e73] hover:text-[#1d1d1f] whitespace-nowrap"
              title={`Вернуть «${column.defaultLabel}»`}
            >
              как было
            </button>
          )}
        </div>
        <p className="text-[11px] text-[#86868b] mt-0.5 truncate">
          {column.side === "lead" ? "заявка" : "резидент"} · {column.hint}
        </p>
      </div>

      {column.canNotify ? (
        <>
          <label className="w-[92px] flex justify-center cursor-pointer" title="Бот напишет человеку о переходе в эту стадию">
            <input type="checkbox" checked={column.notifyResident} onChange={e => onSave({ notifyResident: e.target.checked })} className="h-4 w-4 accent-[#111]" />
          </label>
          <label className="w-[92px] flex justify-center cursor-pointer" title="Ответственный получит уведомление в Telegram">
            <input type="checkbox" checked={column.notifyStaff} onChange={e => onSave({ notifyStaff: e.target.checked })} className="h-4 w-4 accent-[#111]" />
          </label>
        </>
      ) : (
        <span className="col-span-2 text-[11px] text-[#a1a1a6] text-center w-[184px]">вычисляется, переходов нет</span>
      )}
    </div>
  );
}
