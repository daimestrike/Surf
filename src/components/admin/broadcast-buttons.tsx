"use client";

import { useState } from "react";
import { Plus, X, ArrowUp, ArrowDown, Link2, MousePointerClick } from "lucide-react";
import { NativeSelect } from "@/components/ui/native-select";
import {
  BROADCAST_ACTIONS, MAX_BROADCAST_BUTTONS, actionInfo,
  type BroadcastAction, type BroadcastButton,
} from "@/lib/broadcast-buttons";

/** Подпись по умолчанию: менеджеру не нужно придумывать текст для типовой кнопки */
const DEFAULT_TEXT: Record<BroadcastAction, string> = {
  url: "Подробнее",
  event: "Записаться",
  events: "🗓 Мероприятия",
  coffee: "☕ Квантум Кофе",
  manager: "📞 Связаться с менеджером",
  find: "🔎 Найти резидента",
  knowledge: "📚 База знаний",
  photos: "📷 Фотоотчёты",
};

interface EventOption { id: string; title: string; date: string }

/**
 * Кнопки под рассылкой: подпись и что делает нажатие — ссылка или действие
 * бота клуба. В группу действия уходят ссылкой в личку с ботом.
 */
export function BroadcastButtonsEditor({ buttons, onChange, events, disabled }: {
  buttons: BroadcastButton[];
  onChange: (b: BroadcastButton[]) => void;
  events: EventOption[];
  disabled?: boolean;
}) {
  const set = (i: number, patch: Partial<BroadcastButton>) => onChange(buttons.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const move = (i: number, dir: -1 | 1) => {
    const next = [...buttons];
    [next[i], next[i + dir]] = [next[i + dir], next[i]];
    onChange(next);
  };
  // Прошедшие мероприятия не предлагаем: записаться на них уже нельзя
  const [since] = useState(() => Date.now() - 86_400_000);
  const upcoming = events.filter(e => new Date(e.date).getTime() >= since);

  return (
    <div>
      <label className="text-[11px] font-medium text-[#636366] mb-1.5 block">Кнопки под сообщением</label>
      <div className="space-y-2">
        {buttons.map((b, i) => {
          const info = actionInfo(b.action);
          return (
            <div key={i} className="flex gap-2 rounded-xl border border-black/[0.08] bg-white p-2.5">
              <div className="flex flex-col shrink-0">
                <button type="button" disabled={disabled || i === 0} onClick={() => move(i, -1)} title="Выше"
                  className="w-6 h-6 flex items-center justify-center rounded hover:bg-black/[0.06] disabled:opacity-20"><ArrowUp className="h-3 w-3" /></button>
                <button type="button" disabled={disabled || i === buttons.length - 1} onClick={() => move(i, 1)} title="Ниже"
                  className="w-6 h-6 flex items-center justify-center rounded hover:bg-black/[0.06] disabled:opacity-20"><ArrowDown className="h-3 w-3" /></button>
              </div>
              <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input value={b.text} maxLength={40} disabled={disabled} placeholder="Текст кнопки"
                  onChange={e => set(i, { text: e.target.value })}
                  className="h-9 rounded-xl border border-black/10 bg-white/80 px-3 text-[13px]" />
                <NativeSelect value={b.action} disabled={disabled}
                  onChange={e => {
                    const action = e.target.value as BroadcastAction;
                    // Подпись меняем, только если менеджер её не трогал
                    const untouched = !b.text.trim() || b.text === DEFAULT_TEXT[b.action];
                    set(i, { action, target: undefined, ...(untouched ? { text: DEFAULT_TEXT[action] } : {}) });
                  }}>
                  {BROADCAST_ACTIONS.map(a => <option key={a.action} value={a.action}>{a.label}</option>)}
                </NativeSelect>
                {b.action === "url" && (
                  <input value={b.target ?? ""} disabled={disabled} placeholder="https://…" inputMode="url"
                    onChange={e => set(i, { target: e.target.value.trim() })}
                    className="h-9 rounded-xl border border-black/10 bg-white/80 px-3 text-[13px] sm:col-span-2" />
                )}
                {b.action === "event" && (
                  <NativeSelect className="sm:col-span-2" value={b.target ?? ""} disabled={disabled} onChange={e => set(i, { target: e.target.value })}>
                    <option value="">Выберите мероприятие…</option>
                    {upcoming.map(ev => (
                      <option key={ev.id} value={ev.id}>
                        {new Date(ev.date).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", timeZone: "Europe/Moscow" })} · {ev.title}
                      </option>
                    ))}
                  </NativeSelect>
                )}
                {info && <p className="text-[11px] text-[#86868b] sm:col-span-2">{info.hint}</p>}
              </div>
              <button type="button" disabled={disabled} onClick={() => onChange(buttons.filter((_, j) => j !== i))} title="Убрать кнопку"
                className="w-7 h-7 flex items-center justify-center rounded-lg text-[#a1a1a6] hover:text-red-500 hover:bg-red-50 shrink-0">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
      {buttons.length < MAX_BROADCAST_BUTTONS && (
        <button type="button" disabled={disabled}
          onClick={() => onChange([...buttons, { text: DEFAULT_TEXT.events, action: "events" }])}
          className="mt-2 flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[12px] font-medium text-[#1d1d1f] border border-dashed border-black/[0.15] hover:border-black/30 hover:bg-white disabled:opacity-40">
          <Plus className="h-3.5 w-3.5" />Добавить кнопку
        </button>
      )}
      <p className="mt-1.5 text-[11px] text-[#86868b]">
        Действия выполняет бот клуба — как кнопки его меню. В группу кнопка уйдёт ссылкой: нажатие откроет личку с ботом.
      </p>
    </div>
  );
}

/** Кнопки рассылки в карточке и деталях: что увидит получатель */
export function BroadcastButtonsPreview({ buttons }: { buttons: BroadcastButton[] }) {
  if (!buttons.length) return null;
  return (
    <div className="flex flex-col gap-1">
      {buttons.map((b, i) => (
        <span key={i} className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-black/[0.05] px-3 py-1.5 text-[12px] text-[#1d1d1f]">
          {b.action === "url" ? <Link2 className="h-3 w-3" /> : <MousePointerClick className="h-3 w-3" />}{b.text}
        </span>
      ))}
    </div>
  );
}
