"use client";

import { useEffect, useState, useCallback } from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Plus, Send, Trash2, X, Clock, Repeat2, Zap,
  Users, CheckSquare, Square, RefreshCw, Pause, Play,
  CalendarClock, Bell, Eye, Hash, CalendarDays, Sparkles,
} from "lucide-react";
import { formatDate } from "@/lib/utils";
import { PageHelp } from "@/components/ui/page-help";
import { BotVideoComposer } from "@/components/admin/video-notes";
import { RichText, TgHtml } from "@/components/ui/rich-text";
import { htmlToPlain } from "@/lib/tg-html";
import { BroadcastImages, useBroadcastImages, imageFiles } from "@/components/admin/broadcast-images";
import { parseImages } from "@/lib/broadcast-images";
import { parseBroadcastButtons, type BroadcastButton } from "@/lib/broadcast-buttons";
import { BroadcastButtonsEditor, BroadcastButtonsPreview } from "@/components/admin/broadcast-buttons";
import { notify, ask } from "@/components/ui/feedback";
import { PageIcon } from "@/components/admin/page-icon";

// ─── Types ────────────────────────────────────────────────────────────────────

interface Recipient {
  id: string;
  userId: string | null;
  customTelegramId: string | null;
  user: { firstName: string; lastName: string | null; telegramId: string; username: string | null } | null;
}

interface Broadcast {
  botId: string; videoNoteId?: string | null; images?: string; buttons?: string;
  id: string;
  name: string;
  message: string;
  recipientType: string;
  eventId?: string | null;
  status: string;
  scheduleType: string;
  scheduledAt: string | null;
  recurringCron: string | null;
  recurringDesc: string | null;
  triggerType: string | null;
  nextRunAt: string | null;
  lastRunAt: string | null;
  totalSent: number;
  createdAt: string;
  recipients: Recipient[];
  _count: { logs: number };
}

interface User {
  id: string;
  firstName: string;
  lastName: string | null;
  username: string | null;
  telegramId: string;
}

interface Group {
  chatId: string;
  title: string;
  memberCount: number;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const STATUS_LABEL: Record<string, string> = {
  draft: "Черновик", scheduled: "Запланировано", armed: "Ждёт события",
  running: "Отправляется", completed: "Завершено", paused: "Пауза",
};
const STATUS_VARIANT: Record<string, "default" | "secondary" | "success" | "warning" | "destructive"> = {
  draft: "secondary", scheduled: "warning", armed: "warning",
  running: "default", completed: "success", paused: "destructive",
};

/** Рассылку можно поставить на паузу, пока она ждёт своего часа или события */
const PAUSABLE = ["scheduled", "armed"];

const SCHEDULE_ICONS: Record<string, React.ElementType> = {
  immediate: Send, scheduled: CalendarClock, recurring: Repeat2, trigger: Zap,
};

const DAYS = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];

function buildCron(type: string, time: string, dayOfWeek: string, dayOfMonth: string, interval: string) {
  if (type === "daily") return `daily:${time.replace(":", ".")}`;
  if (type === "weekly") return `weekly:${dayOfWeek}:${time.replace(":", ".")}`;
  if (type === "monthly") return `monthly:${dayOfMonth}:${time.replace(":", ".")}`;
  if (type === "interval") return `interval:${interval}`;
  return "";
}

function describeCron(cron: string): string {
  if (!cron) return "";
  const p = cron.split(":");
  if (p[0] === "daily") return `Ежедневно в ${p[1].replace(".", ":")}`;
  if (p[0] === "weekly") return `Каждый ${DAYS[parseInt(p[1])]} в ${p[2].replace(".", ":")}`;
  if (p[0] === "monthly") return `${p[1]}-го числа в ${p[2].replace(".", ":")}`;
  if (p[0] === "interval") return `Каждые ${p[1]} минут`;
  return cron;
}

// ─── Toggle ───────────────────────────────────────────────────────────────────

function Toggle({ checked, onChange }: { checked: boolean; onChange: () => void }) {
  return (
    <button type="button" onClick={onChange}
      className={`relative w-8 h-4 rounded-full transition-colors duration-200 ${checked ? "bg-[#111]" : "bg-black/15"}`}>
      <span className={`absolute top-0.5 w-3 h-3 rounded-full bg-white shadow transition-transform duration-200 ${checked ? "translate-x-4" : "translate-x-0.5"}`} />
    </button>
  );
}

// ─── User picker ──────────────────────────────────────────────────────────────

function UserPicker({ users, selected, onChange }: {
  users: User[]; selected: string[]; onChange: (ids: string[]) => void;
}) {
  const [search, setSearch] = useState("");
  const filtered = users.filter(u =>
    `${u.firstName} ${u.lastName || ""} ${u.username || ""} ${u.telegramId}`.toLowerCase().includes(search.toLowerCase())
  );

  const toggle = (id: string) =>
    onChange(selected.includes(id) ? selected.filter(s => s !== id) : [...selected, id]);

  return (
    <div className="border border-black/10 rounded-xl overflow-hidden">
      <div className="p-2 border-b border-black/6">
        <Input placeholder="Поиск резидентов…" value={search} onChange={e => setSearch(e.target.value)} className="h-7 text-[12px]" />
      </div>
      <div className="max-h-48 overflow-y-auto divide-y divide-black/[0.04]">
        {filtered.map(u => {
          const on = selected.includes(u.id);
          return (
            <div key={u.id} className="flex items-center gap-2.5 px-3 py-2 cursor-pointer hover:bg-black/[0.03]" onClick={() => toggle(u.id)}>
              {on ? <CheckSquare className="h-4 w-4 text-[#111] shrink-0" /> : <Square className="h-4 w-4 text-[#a1a1a6] shrink-0" />}
              <div className="min-w-0">
                <p className="text-[12px] font-medium text-[#111] truncate">{u.firstName} {u.lastName}</p>
                <p className="text-[10px] text-[#6e6e73]">{u.username ? `@${u.username} · ` : ""}TG: {u.telegramId}</p>
              </div>
            </div>
          );
        })}
      </div>
      <div className="px-3 py-1.5 bg-black/[0.02] border-t border-black/[0.04] text-[11px] text-[#6e6e73]">
        Выбрано: {selected.length} из {users.length}
      </div>
    </div>
  );
}

// ─── Create Form ──────────────────────────────────────────────────────────────

interface EventOption { id: string; title: string; date: string; location: string | null; registrations: unknown[] }

interface FormState {
  botId: string; videoNoteId: string; images: string[]; buttons: BroadcastButton[];
  name: string; message: string;
  eventId: string;
  aiBrief: string;
  recipientType: string;
  groupChatId: string;
  selectedUserIds: string[];
  customTelegramIds: string;
  scheduleType: string;
  scheduledAt: string;
  recurringType: string;
  recurringTime: string;
  recurringDay: string;
  recurringDayOfMonth: string;
  recurringInterval: string;
  triggerType: string;
}

const defaultForm: FormState = {
  botId: "", videoNoteId: "", images: [], buttons: [],
  name: "", message: "",
  eventId: "",
  aiBrief: "",
  recipientType: "all",
  groupChatId: "",
  selectedUserIds: [],
  customTelegramIds: "",
  scheduleType: "immediate",
  scheduledAt: "",
  recurringType: "daily",
  recurringTime: "09:00",
  recurringDay: "1",
  recurringDayOfMonth: "1",
  recurringInterval: "60",
  triggerType: "on_registration",
};

function CreateForm({ users, groups, events, onClose, onCreated }: {
  users: User[]; groups: Group[]; events: EventOption[]; onClose: () => void; onCreated: () => void;
}) {
  const [form, setForm] = useState<FormState>(defaultForm);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [composing, setComposing] = useState(false);
  const f = (k: Partial<FormState>) => setForm(p => ({ ...p, ...k }));

  const selectedEvent = events.find(e => e.id === form.eventId);

  /** AI собирает текст из карточки мероприятия и задачи менеджера; правится дальше в редакторе */
  const compose = async () => {
    setComposing(true); setError("");
    try {
      const res = await fetch("/api/broadcasts/compose", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId: form.eventId || null, brief: form.aiBrief, audience: form.recipientType === "event" ? "event" : "all" }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Не удалось сгенерировать текст");
      f({ message: d.message, ...(form.name.trim() ? {} : { name: d.name }) });
    } catch (e) { setError((e as Error).message); } finally { setComposing(false); }
  };

  const pictures = useBroadcastImages(form.images.length, urls => setForm(p => ({ ...p, images: [...p.images, ...urls].slice(0, 10) })));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);

    const cron = form.scheduleType === "recurring"
      ? buildCron(form.recurringType, form.recurringTime, form.recurringDay, form.recurringDayOfMonth, form.recurringInterval)
      : null;

    const customIds = form.customTelegramIds
      .split(/[\n,;]+/)
      .map(s => s.trim())
      .filter(Boolean);

    setError("");
    try {
    const res = await fetch("/api/broadcasts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: form.name,
        message: form.message,
        botId: form.botId, videoNoteId: form.videoNoteId, images: form.images, buttons: form.buttons,
        recipientType: form.recipientType,
        groupChatId: form.recipientType === "group" ? form.groupChatId : "",
        eventId: form.eventId || null,
        scheduleType: form.scheduleType,
        scheduledAt: form.scheduledAt || null,
        recurringCron: cron,
        recurringDesc: cron ? describeCron(cron) : null,
        triggerType: form.scheduleType === "trigger" ? form.triggerType : null,
        selectedUserIds: form.recipientType === "selected" ? form.selectedUserIds : [],
        customTelegramIds: form.recipientType === "custom" ? customIds : [],
      }),
    });

    if (!res.ok) { const d = await res.json(); throw new Error(d.error || "Не удалось создать рассылку"); }
    onCreated();
    } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  };

  return (
    <div className="surface">
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-4 border-b border-black/[0.05]">
        <p className="font-semibold text-[14px] text-[#111]">Новая рассылка</p>
        <button onClick={onClose} className="w-6 h-6 flex items-center justify-center rounded-full bg-black/5 hover:bg-black/10">
          <X className="h-3.5 w-3.5 text-[#4a4a4f]" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="p-5 space-y-5">
        {/* Name */}
        <div>
          <label className="text-[11px] font-medium text-[#636366] mb-1 block">Название рассылки *</label>
          <Input value={form.name} onChange={e => f({ name: e.target.value })} placeholder="Например: Анонс бизнес-завтрака" required />
        </div>

        <BotVideoComposer botId={form.botId} videoNoteId={form.videoNoteId} disabled={saving} onChange={(botId, videoNoteId) => f({ botId, videoNoteId })} />
        {error && <p role="alert" className="text-red-600 text-sm">{error}</p>}
        {/* Event + AI */}
        <div className="rounded-xl border border-dashed border-[#d1d1d6] p-3 space-y-2.5">
          <div>
            <label className="text-[11px] font-medium text-[#636366] mb-1 block flex items-center gap-1"><CalendarDays className="h-3 w-3" />Мероприятие (необязательно)</label>
            <select
              value={form.eventId}
              onChange={e => f({ eventId: e.target.value, ...(e.target.value ? {} : form.recipientType === "event" ? { recipientType: "all" } : {}) })}
              className="h-9 w-full rounded-xl border border-black/10 bg-white/80 px-3 text-[13px] text-[#111] focus:outline-none focus:ring-2 focus:ring-black/12"
            >
              <option value="">— без привязки —</option>
              {events.map(e => (
                <option key={e.id} value={e.id}>{formatDate(e.date)} · {e.title}{e.registrations.length ? ` · записались: ${e.registrations.length}` : ""}</option>
              ))}
            </select>
            <p className="text-[10px] text-[#86868b] mt-1">Название, дата, место, цена и места подтянутся в текст сами. Даёт вариант получателей «Записавшиеся».</p>
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#636366] mb-1 block flex items-center gap-1"><Sparkles className="h-3 w-3" />Что написать — задача для AI</label>
            <div className="flex gap-2">
              <Input
                value={form.aiBrief} onChange={e => f({ aiBrief: e.target.value })}
                placeholder={selectedEvent ? "напомни, что осталось мало мест; попроси подтвердить участие" : "о чём рассылка: повод, что сделать, до какого числа"}
              />
              <Button type="button" variant="outline" onClick={compose} disabled={composing || saving || (!form.eventId && !form.aiBrief.trim())} className="shrink-0">
                {composing ? "Пишем…" : form.message ? "Переписать" : "Сгенерировать"}
              </Button>
            </div>
            <p className="text-[10px] text-[#86868b] mt-1">
              {form.recipientType === "event" ? "Текст будет для тех, кто уже записан — без приглашения записаться." : "Текст будет приглашением для всех резидентов."} Результат можно править ниже.
            </p>
          </div>
        </div>

        {/* Message — картинку можно вставить прямо сюда из буфера */}
        <div
          onPaste={e => {
            const files = imageFiles(e.clipboardData?.files);
            if (files.length === 0 || form.videoNoteId) return;
            e.preventDefault();
            pictures.add(files);
          }}
        >
          <label className="text-[11px] font-medium text-[#636366] mb-1.5 block">Текст сообщения (необязателен с кружком или картинками)</label>
          <RichText value={form.message} onChange={v => f({ message: v })} rows={7}
                placeholder={"Привет! 👋\n\nПриглашаем на Бизнес-завтрак…"} />
          {form.images.length > 0 && htmlToPlain(form.message).length > 1024 && (
            <p className="mt-1 text-[11px] text-amber-600">Текст длиннее 1024 символов — Telegram не даст поставить его подписью, он придёт отдельным сообщением после картинок.</p>
          )}
        </div>

        <BroadcastImages
          images={form.images}
          onChange={images => f({ images })}
          onAdd={pictures.add}
          uploading={pictures.uploading}
          error={pictures.error}
          disabled={saving}
          blockedReason={form.videoNoteId ? "С кружком картинки не отправить — уберите кружок, чтобы добавить их." : undefined}
        />

        <BroadcastButtonsEditor buttons={form.buttons} onChange={buttons => f({ buttons })} events={events} disabled={saving} />

        {/* Recipients */}
        <div>
          <label className="text-[11px] font-medium text-[#636366] mb-2 block">Получатели</label>
          <div className="flex gap-2 mb-3 flex-wrap">
            {[
              { v: "all", l: "Все резиденты", icon: Users },
              ...(form.eventId ? [{ v: "event", l: `Записавшиеся (${selectedEvent?.registrations.length ?? 0})`, icon: CalendarDays }] : []),
              { v: "selected", l: "Выбрать", icon: CheckSquare },
              { v: "custom", l: "Свои ID", icon: Plus },
              { v: "group", l: "Группа", icon: Hash },
            ].map(({ v, l, icon: Icon }) => (
              <button
                key={v} type="button"
                onClick={() => f({ recipientType: v })}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[12px] font-medium transition-all border ${
                  form.recipientType === v
                    ? "bg-[#111] text-white border-[#111]"
                    : "border-black/10 text-[#3f3f44] hover:bg-black/[0.04]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />{l}
              </button>
            ))}
          </div>

          {form.recipientType === "event" && selectedEvent && (
            <p className="text-[12px] text-[#4a4a4f]">
              Получат все, кто записан на «{selectedEvent.title}» — с подтверждённой оплатой и ожидающие подтверждения. Отменённые записи не в счёт.
            </p>
          )}

          {form.recipientType === "selected" && (
            <UserPicker users={users} selected={form.selectedUserIds} onChange={ids => f({ selectedUserIds: ids })} />
          )}

          {form.recipientType === "custom" && (
            <div>
              <Textarea
                value={form.customTelegramIds}
                onChange={e => f({ customTelegramIds: e.target.value })}
                rows={3}
                placeholder={"123456789\n987654321\n..."}
              />
              <p className="text-[10px] text-[#86868b] mt-1">Telegram ID через запятую, точку с запятой или новую строку</p>
            </div>
          )}

          {form.recipientType === "group" && (
            <div>
              {groups.length === 0 ? (
                <p className="text-[12px] text-[#6e6e73]">Бот не добавлен ни в одну группу. Добавьте бота в группу — он появится здесь автоматически.</p>
              ) : (
                <select
                  value={form.groupChatId}
                  onChange={e => f({ groupChatId: e.target.value })}
                  required
                  className="h-9 w-full rounded-xl border border-black/10 bg-white/80 px-3 text-[13px] text-[#111] focus:outline-none focus:ring-2 focus:ring-black/12"
                >
                  <option value="">— выберите группу —</option>
                  {groups.map(g => (
                    <option key={g.chatId} value={g.chatId}>{g.title} ({g.memberCount} уч.)</option>
                  ))}
                </select>
              )}
              <p className="text-[10px] text-[#86868b] mt-1">Сообщение будет отправлено одним постом в выбранную группу</p>
            </div>
          )}
        </div>

        {/* Schedule type */}
        <div>
          <label className="text-[11px] font-medium text-[#636366] mb-2 block">Когда отправить</label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              { v: "immediate", l: "Сразу",       d: "Отправить немедленно",       icon: Send },
              { v: "scheduled", l: "Дата/время",  d: "Один раз в указанное время", icon: Clock },
              { v: "recurring", l: "Повтор",       d: "По расписанию",              icon: Repeat2 },
              { v: "trigger",   l: "Триггер",      d: "По событию",                 icon: Zap },
            ].map(({ v, l, d, icon: Icon }) => (
              <button
                key={v} type="button"
                onClick={() => f({ scheduleType: v })}
                className={`flex flex-col items-start gap-1.5 p-3 rounded-xl border text-left transition-all ${
                  form.scheduleType === v
                    ? "bg-[#111] text-white border-[#111]"
                    : "border-black/10 hover:bg-black/[0.03] text-[#333]"
                }`}
              >
                <Icon className="h-4 w-4" />
                <div>
                  <p className="text-[12px] font-semibold">{l}</p>
                  <p className={`text-[10px] leading-tight ${form.scheduleType === v ? "text-white/60" : "text-[#6e6e73]"}`}>{d}</p>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Scheduled options */}
        {form.scheduleType === "scheduled" && (
          <div>
            <label className="text-[11px] font-medium text-[#636366] mb-1 block">Дата и время отправки *</label>
            <Input type="datetime-local" value={form.scheduledAt} onChange={e => f({ scheduledAt: e.target.value })} required />
          </div>
        )}

        {/* Recurring options */}
        {form.scheduleType === "recurring" && (
          <div className="bg-black/[0.025] rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap gap-2">
              {[
                { v: "daily", l: "Ежедневно" },
                { v: "weekly", l: "Еженедельно" },
                { v: "monthly", l: "Ежемесячно" },
                { v: "interval", l: "Интервал" },
              ].map(({ v, l }) => (
                <button key={v} type="button" onClick={() => f({ recurringType: v })}
                  className={`px-3 py-1 rounded-lg text-[12px] font-medium transition-all ${form.recurringType === v ? "bg-[#111] text-white" : "bg-black/6 text-[#3f3f44] hover:bg-black/10"}`}>
                  {l}
                </button>
              ))}
            </div>

            {form.recurringType !== "interval" && (
              <div className="flex gap-3 flex-wrap">
                {form.recurringType === "weekly" && (
                  <div className="flex-1 min-w-28">
                    <label className="text-[11px] text-[#636366] block mb-1">День недели</label>
                    <select value={form.recurringDay} onChange={e => f({ recurringDay: e.target.value })}
                      className="h-9 w-full rounded-xl border border-black/10 bg-white/80 px-3 text-[13px] focus:outline-none">
                      {DAYS.map((d, i) => <option key={i} value={i}>{d}</option>)}
                    </select>
                  </div>
                )}
                {form.recurringType === "monthly" && (
                  <div className="flex-1 min-w-28">
                    <label className="text-[11px] text-[#636366] block mb-1">День месяца</label>
                    <Input type="number" min="1" max="28" value={form.recurringDayOfMonth}
                      onChange={e => f({ recurringDayOfMonth: e.target.value })} />
                  </div>
                )}
                <div className="flex-1 min-w-28">
                  <label className="text-[11px] text-[#636366] block mb-1">Время</label>
                  <Input type="time" value={form.recurringTime} onChange={e => f({ recurringTime: e.target.value })} />
                </div>
              </div>
            )}

            {form.recurringType === "interval" && (
              <div>
                <label className="text-[11px] text-[#636366] block mb-1">Интервал (минуты)</label>
                <Input type="number" min="5" value={form.recurringInterval} onChange={e => f({ recurringInterval: e.target.value })} placeholder="60" />
              </div>
            )}

            <p className="text-[11px] text-[#636366]">
              📅 {describeCron(buildCron(form.recurringType, form.recurringTime, form.recurringDay, form.recurringDayOfMonth, form.recurringInterval)) || "Настройте расписание"}
            </p>
          </div>
        )}

        {/* Trigger options */}
        {form.scheduleType === "trigger" && (
          <div>
            <label className="text-[11px] font-medium text-[#636366] mb-2 block">Событие-триггер</label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {[
                { v: "on_registration", l: "Запись на мероприятие", d: "При регистрации резидента" },
                { v: "on_payment",      l: "Успешная оплата",        d: "После подтверждения платежа" },
                { v: "on_first_join",   l: "Первый вход в бот",      d: "При первом /start" },
              ].map(({ v, l, d }) => (
                <button key={v} type="button" onClick={() => f({ triggerType: v })}
                  className={`flex flex-col items-start gap-0.5 p-3 rounded-xl border text-left transition-all ${
                    form.triggerType === v ? "bg-[#111] text-white border-[#111]" : "border-black/10 hover:bg-black/[0.03]"
                  }`}>
                  <p className="text-[12px] font-semibold">{l}</p>
                  <p className={`text-[10px] ${form.triggerType === v ? "text-white/60" : "text-[#6e6e73]"}`}>{d}</p>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Actions */}
        <div className="flex gap-2 justify-end pt-2 border-t border-black/[0.05]">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>Отмена</Button>
          {form.scheduleType === "immediate" ? (
            <Button type="submit" size="sm" disabled={saving} className="gap-1.5">
              <Send className="h-3.5 w-3.5" />
              {saving ? "Отправляем…" : "Создать и отправить"}
            </Button>
          ) : (
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? "Сохраняем…" : "Запланировать"}
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}

// ─── Broadcast Card ───────────────────────────────────────────────────────────

function BroadcastCard({ b, onSend, onPause, onDelete, onDetail }: {
  b: Broadcast; onSend: () => void; onPause: (paused: boolean) => void; onDelete: () => void; onDetail: () => void;
}) {
  const [sending, setSending] = useState(false);
  const Icon = SCHEDULE_ICONS[b.scheduleType] || Send;

  const handleSend = async () => {
    setSending(true);
    await onSend();
    setSending(false);
  };

  return (
    <div className="group flex items-start gap-3 px-4 py-3.5 hover:bg-black/[0.02] transition-colors border-b border-black/[0.04] last:border-0">
      {/* Icon */}
      <div className="w-8 h-8 rounded-xl bg-black/5 flex items-center justify-center shrink-0 mt-0.5">
        <Icon className="h-4 w-4 text-[#3f3f44]" />
      </div>

      {/* Content */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap mb-1">
          <p className="font-semibold text-[13px] text-[#111] truncate">{b.name}</p>
          <Badge variant={STATUS_VARIANT[b.status]}>{STATUS_LABEL[b.status]}</Badge>
        </div>

        <p className="text-[12px] text-[#4a4a4f] line-clamp-1 mb-1.5">
          {parseImages(b.images).length > 0 && <span className="mr-1">🖼 {parseImages(b.images).length > 1 ? `${parseImages(b.images).length} ·` : "·"}</span>}
          {htmlToPlain(b.message)}
        </p>

        <div className="flex flex-wrap gap-3 text-[11px] text-[#6e6e73]">
          <span className="flex items-center gap-1">
            <Users className="h-3 w-3" />
            {b.recipientType === "all" ? "Все резиденты" :
             b.recipientType === "event" ? "Записавшиеся на мероприятие" :
             b.recipientType === "group" ? "Группа" :
             b.recipientType === "selected" ? `${b.recipients.length} выбрано` :
             `${b.recipients.length} TG ID`}
          </span>
          {b.totalSent > 0 && (
            <span className="flex items-center gap-1 text-emerald-600">
              <Send className="h-3 w-3" />
              {b.totalSent} отправлено
            </span>
          )}
          {b.nextRunAt && (
            <span className="flex items-center gap-1 text-amber-600">
              <Clock className="h-3 w-3" />
              {formatDate(b.nextRunAt)}
            </span>
          )}
          {b.recurringDesc && (
            <span className="flex items-center gap-1">
              <Repeat2 className="h-3 w-3" />
              {b.recurringDesc}
            </span>
          )}
          {b.triggerType && (
            <span className="flex items-center gap-1">
              <Zap className="h-3 w-3" />
              {b.triggerType === "on_registration" ? "Запись" :
               b.triggerType === "on_payment" ? "Оплата" : "Первый вход"}
            </span>
          )}
        </div>
      </div>

      {/* Actions */}
      <div className="flex items-center gap-1 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
        <button onClick={onDetail} title="Детали" className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/6">
          <Eye className="h-3.5 w-3.5 text-[#6e6e73]" />
        </button>
        {PAUSABLE.includes(b.status) && (
          <button onClick={() => onPause(true)} title="Поставить на паузу" className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/6">
            <Pause className="h-3.5 w-3.5 text-[#6e6e73]" />
          </button>
        )}
        {b.status === "paused" && (
          <button onClick={() => onPause(false)} title="Возобновить" className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/6">
            <Play className="h-3.5 w-3.5 text-[#6e6e73]" />
          </button>
        )}
        {/* Отправить вручную можно всё, что прямо сейчас не отправляется */}
        {b.status !== "running" && (
          <button onClick={handleSend} disabled={sending} title="Отправить сейчас" className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-emerald-50">
            {sending
              ? <RefreshCw className="h-3.5 w-3.5 text-emerald-600 animate-spin" />
              : <Send className="h-3.5 w-3.5 text-emerald-600" />}
          </button>
        )}
        <button onClick={onDelete} title="Удалить" className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-red-50">
          <Trash2 className="h-3.5 w-3.5 text-red-400" />
        </button>
      </div>
    </div>
  );
}

// ─── Detail Drawer ────────────────────────────────────────────────────────────

function DetailDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const [data, setData] = useState<(Broadcast & { logs: Array<{ id: string; telegramId: string; firstName: string | null; status: string; error: string | null; sentAt: string }> }) | null>(null);

  useEffect(() => {
    fetch(`/api/broadcasts/${id}`).then(r => r.json()).then(setData);
  }, [id]);

  if (!data) return (
    <div className="fixed inset-y-0 right-0 w-[360px] bg-white/90 backdrop-blur-xl border-l border-black/[0.06] flex items-center justify-center">
      <div className="w-6 h-6 rounded-full border-2 border-[#111] border-t-transparent animate-spin" />
    </div>
  );

  const sent = data.logs.filter(l => l.status === "sent").length;
  const failed = data.logs.filter(l => l.status === "failed").length;

  return (
    <div className="fixed inset-y-0 right-0 w-[360px] bg-white/90 backdrop-blur-2xl border-l border-black/[0.06] flex flex-col z-50 shadow-[-8px_0_32px_rgba(0,0,0,0.08)]">
      <div className="flex items-center justify-between px-5 py-4 border-b border-black/[0.05]">
        <p className="font-semibold text-[14px] text-[#111]">{data.name}</p>
        <button onClick={onClose} className="w-6 h-6 flex items-center justify-center rounded-full bg-black/5 hover:bg-black/10">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-5">
        {/* Stats */}
        <div className="grid grid-cols-3 gap-2">
          {[
            { l: "Отправлено", v: sent, c: "text-emerald-600" },
            { l: "Ошибок",     v: failed, c: "text-red-500" },
            { l: "Всего",      v: data.totalSent, c: "text-[#111]" },
          ].map(({ l, v, c }) => (
            <div key={l} className="bg-black/[0.03] rounded-xl p-3 text-center">
              <p className={`font-bold text-[20px] ${c}`}>{v}</p>
              <p className="text-[10px] text-[#6e6e73]">{l}</p>
            </div>
          ))}
        </div>

        {/* Message preview */}
        <div>
          <p className="text-[11px] font-medium text-[#636366] mb-2">Сообщение</p>
          <div className="bg-black/[0.025] rounded-xl p-3 text-[12px] text-[#333] leading-relaxed">
            {data.videoNoteId && <video src={`/api/video-notes/${data.videoNoteId}`} controls playsInline className="w-44 h-44 rounded-full object-cover bg-black" />}
            {parseImages(data.images).length > 0 && (
              <div className="grid grid-cols-3 gap-1.5 mb-2">
                {parseImages(data.images).map((url, i) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={url} src={url} alt={`Картинка ${i + 1}`} className="aspect-square w-full rounded-lg object-cover bg-black/5" />
                ))}
              </div>
            )}
            <TgHtml html={data.message} />
            {parseBroadcastButtons(data.buttons ?? "[]").length > 0 && (
              <div className="mt-2.5"><BroadcastButtonsPreview buttons={parseBroadcastButtons(data.buttons ?? "[]")} /></div>
            )}
          </div>
        </div>

        {/* Logs */}
        {data.logs.length > 0 && (
          <div>
            <p className="text-[11px] font-medium text-[#636366] mb-2">Лог отправок ({data.logs.length})</p>
            <div className="border border-black/8 rounded-xl overflow-hidden divide-y divide-black/[0.04]">
              {data.logs.slice(0, 50).map(log => (
                <div key={log.id} className="flex items-center gap-2.5 px-3 py-2">
                  <div className={`w-1.5 h-1.5 rounded-full shrink-0 ${log.status === "sent" ? "bg-emerald-500" : "bg-red-400"}`} />
                  <div className="flex-1 min-w-0">
                    <p className="text-[11px] text-[#333]">{log.firstName || log.telegramId}</p>
                    {log.error && <p className="text-[10px] text-red-500 truncate">{log.error}</p>}
                  </div>
                  <p className="text-[10px] text-[#86868b] shrink-0">
                    {new Date(log.sentAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function BroadcastsPage() {
  const [broadcasts, setBroadcasts] = useState<Broadcast[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [events, setEvents] = useState<EventOption[]>([]);
  const [loading, setLoading] = useState(true);
  // ?new=1 — пришли по отсылке «Создать рассылку» из задачи: форма сразу открыта
  const [showCreate, setShowCreate] = useState(useSearchParams().get("new") === "1");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [filter, setFilter] = useState("all");

  const load = useCallback(async () => {
    const [b, u, g, ev] = await Promise.all([
      fetch("/api/broadcasts").then(r => r.json()),
      fetch("/api/users").then(r => r.json()),
      fetch("/api/groups").then(r => r.json()),
      fetch("/api/events").then(r => r.json()),
    ]);
    setBroadcasts(b); setUsers(u); setGroups(Array.isArray(g) ? g : []);
    // Только будущие: анонсировать прошедшее незачем
    setEvents(Array.isArray(ev) ? (ev as EventOption[]).filter(e => new Date(e.date).getTime() > Date.now()) : []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  // Пока что-то отправляется — обновляем список, чтобы статус не залипал на «Отправляется»
  const hasRunning = broadcasts.some(b => b.status === "running");
  useEffect(() => {
    if (!hasRunning) return;
    const t = setInterval(load, 5_000);
    return () => clearInterval(t);
  }, [hasRunning, load]);

  const handleSend = async (id: string) => {
    const b = broadcasts.find(x => x.id === id);
    if (!await ask(`Отправить «${b?.name}» сейчас?`)) return;

    const res = await fetch(`/api/broadcasts/${id}/send`, { method: "POST" });
    const result = await res.json().catch(() => null);
    if (result?.errors?.length) notify(`Ошибки при отправке:\n${result.errors.slice(0, 5).join("\n")}`);
    load();
  };

  const handlePause = async (id: string, paused: boolean) => {
    await fetch(`/api/broadcasts/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: paused ? "paused" : "resume" }),
    });
    load();
  };

  const handleDelete = async (id: string) => {
    if (!await ask("Удалить рассылку?")) return;
    await fetch(`/api/broadcasts/${id}`, { method: "DELETE" });
    load();
  };

  const filtered = broadcasts.filter(b => filter === "all" || b.status === filter);

  const counts = {
    all: broadcasts.length,
    draft: broadcasts.filter(b => b.status === "draft").length,
    scheduled: broadcasts.filter(b => b.status === "scheduled").length,
    armed: broadcasts.filter(b => b.status === "armed").length,
    completed: broadcasts.filter(b => b.status === "completed").length,
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <PageIcon />
            <h1 className="page-title">Рассылки</h1>
            <PageHelp
              title="Рассылки"
              description="Отправка сообщений резидентам через Telegram-бота. Поддерживаются разовые, запланированные и повторяющиеся рассылки."
              sections={[
                { icon: "📨", title: "Новая рассылка", body: "Нажмите «Создать» чтобы написать сообщение и выбрать получателей — всех резидентов или конкретных людей." },
                { icon: "⏰", title: "Запланировать", body: "Выберите тип «По расписанию» и укажите дату и время отправки — бот отправит автоматически." },
                { icon: "🔁", title: "Повторяющиеся", body: "Тип «Регулярная» позволяет отправлять сообщения ежедневно, еженедельно или по своему расписанию (cron)." },
                { icon: "⚡", title: "По триггеру", body: "Рассылка может запускаться автоматически при регистрации нового резидента или его первом сообщении боту." },
                { icon: "📊", title: "Статистика", body: "В карточке рассылки видно сколько сообщений отправлено и когда был последний запуск." },
              ]}
            />
          </div>
          <p className="text-[12px] text-[#636366] mt-0.5">{broadcasts.length} кампаний · {broadcasts.reduce((s, b) => s + b.totalSent, 0)} отправлено</p>
        </div>
        <Button size="sm" onClick={() => setShowCreate(true)} className="gap-1.5">
          <Plus className="h-3.5 w-3.5" />Создать
        </Button>
      </div>

      {/* Create form */}
      {showCreate && (
        <CreateForm users={users} groups={groups} events={events} onClose={() => setShowCreate(false)} onCreated={() => { setShowCreate(false); load(); }} />
      )}

      {/* Filter tabs */}
      <div className="flex gap-1">
        {[
          { v: "all", l: "Все" },
          { v: "draft", l: "Черновики" },
          { v: "scheduled", l: "Запланировано" },
          { v: "armed", l: "Триггеры" },
          { v: "completed", l: "Завершено" },
        ].map(({ v, l }) => (
          <button key={v} onClick={() => setFilter(v)}
            className={`px-3 py-1.5 rounded-lg text-[12px] font-medium transition-all ${filter === v ? "bg-[#111] text-white" : "text-[#4a4a4f] hover:bg-black/[0.05]"}`}>
            {l} {counts[v as keyof typeof counts] > 0 && <span className={`ml-1 text-[10px] ${filter === v ? "text-white/60" : "text-[#86868b]"}`}>{counts[v as keyof typeof counts]}</span>}
          </button>
        ))}
      </div>

      {/* List */}
      {loading ? (
        <div className="flex justify-center py-12"><div className="w-6 h-6 rounded-full border-2 border-[#111] border-t-transparent animate-spin" /></div>
      ) : (
        <div className="surface overflow-hidden">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center py-12 text-[#a1a1a6]">
              <Bell className="h-8 w-8 mb-2" />
              <p className="text-[13px]">Нет рассылок</p>
              <p className="text-[11px] mt-0.5">Создайте первую кампанию</p>
            </div>
          ) : (
            filtered.map(b => (
              <BroadcastCard
                key={b.id} b={b}
                onSend={() => handleSend(b.id)}
                onPause={(paused) => handlePause(b.id, paused)}
                onDelete={() => handleDelete(b.id)}
                onDetail={() => setDetailId(b.id)}
              />
            ))
          )}
        </div>
      )}

      {/* Detail drawer */}
      {detailId && <DetailDrawer id={detailId} onClose={() => setDetailId(null)} />}
    </div>
  );
}
