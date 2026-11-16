"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";

export interface GoogleEvent {
  uid: string; title: string; description: string | null; location: string | null;
  start: string; end: string | null; isFullDay: boolean;
}

function dateKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function buildMonthCells(monthDate: Date): (Date | null)[] {
  const year = monthDate.getFullYear();
  const month = monthDate.getMonth();
  const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7; // 0 = понедельник
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const totalCells = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;
  return Array.from({ length: totalCells }, (_, i) => {
    const dayNum = i - firstWeekday + 1;
    return dayNum >= 1 && dayNum <= daysInMonth ? new Date(year, month, dayNum) : null;
  });
}

const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

const MONTHS = [
  "январь", "февраль", "март", "апрель", "май", "июнь",
  "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь",
];

/**
 * Заглавная только у первой буквы.
 *
 * CSS-класс capitalize поднимает регистр у каждого слова, и «суббота, 22 августа»
 * превращалось в «Суббота, 22 Августа» — по-русски так не пишут.
 */
function upperFirst(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Русская локаль на {month:"long", year:"numeric"} выдаёт «август 2026 г.» — «г.» тут лишнее */
function monthTitle(d: Date): string {
  return `${upperFirst(MONTHS[d.getMonth()])} ${d.getFullYear()}`;
}

export function GoogleCalendarView({ events, onCreateEvent }: { events: GoogleEvent[]; onCreateEvent?: (ge: GoogleEvent) => void }) {
  const today = new Date();
  const [month, setMonth] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [selectedDay, setSelectedDay] = useState(today);

  const eventsByDay = new Map<string, GoogleEvent[]>();
  for (const ge of events) {
    const key = dateKey(new Date(ge.start));
    if (!eventsByDay.has(key)) eventsByDay.set(key, []);
    eventsByDay.get(key)!.push(ge);
  }

  const cells = buildMonthCells(month);
  const monthLabel = monthTitle(month);
  const canPrev = month.getFullYear() > today.getFullYear() || (month.getFullYear() === today.getFullYear() && month.getMonth() > today.getMonth());
  const selectedKey = dateKey(selectedDay);
  const selectedEvents = (eventsByDay.get(selectedKey) || []).slice().sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());

  return (
    <div className="flex flex-col sm:flex-row gap-3 items-start">
      <div className="w-[248px] shrink-0 rounded-2xl border border-black/[0.06] bg-white/60 overflow-hidden">
        <div className="flex items-center justify-between px-2.5 py-2 border-b border-black/5">
          <button
            type="button"
            onClick={() => setMonth(m => new Date(m.getFullYear(), m.getMonth() - 1, 1))}
            disabled={!canPrev}
            className="w-5 h-5 flex items-center justify-center rounded-md hover:bg-black/5 disabled:opacity-25 disabled:hover:bg-transparent transition-colors"
          >
            <ChevronLeft className="h-3 w-3 text-[#545458]" />
          </button>
          <p className="font-semibold text-[11px] text-[#1d1d1f]">{monthLabel}</p>
          <button
            type="button"
            onClick={() => setMonth(m => new Date(m.getFullYear(), m.getMonth() + 1, 1))}
            className="w-5 h-5 flex items-center justify-center rounded-md hover:bg-black/5 transition-colors"
          >
            <ChevronRight className="h-3 w-3 text-[#545458]" />
          </button>
        </div>

        <div className="grid grid-cols-7 text-center text-[8.5px] font-medium text-[#86868b] px-1.5 pt-1.5">
          {WEEKDAYS.map(w => <div key={w} className="py-0.5">{w}</div>)}
        </div>
        <div className="grid grid-cols-7 gap-0.5 px-1.5 pb-1.5">
          {cells.map((date, i) => {
            if (!date) return <div key={i} />;
            const key = dateKey(date);
            const dayEvents = eventsByDay.get(key) || [];
            const isToday = key === dateKey(today);
            const isSelected = key === selectedKey;
            return (
              <button
                key={i}
                type="button"
                onClick={() => setSelectedDay(date)}
                className={`relative aspect-square flex items-center justify-center rounded-md text-[10px] transition-colors ${
                  isSelected
                    ? "bg-[#1d1d1f] text-white font-medium"
                    : isToday
                      ? "bg-blue-50 text-blue-700 font-medium"
                      : "hover:bg-black/4 text-[#3a3a3c]"
                }`}
              >
                {date.getDate()}
                {dayEvents.length > 0 && (
                  <span className={`absolute bottom-0.5 w-[3px] h-[3px] rounded-full ${isSelected ? "bg-white" : "bg-blue-500"}`} />
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 min-w-0 rounded-2xl border border-black/[0.06] bg-white/60 px-4 py-3.5 space-y-2.5">
        <p className="text-[12px] font-medium text-[#1d1d1f]">
          {upperFirst(selectedDay.toLocaleDateString("ru-RU", { day: "numeric", month: "long", weekday: "long" }))}
        </p>
        {selectedEvents.length === 0 ? (
          <p className="text-[13px] text-[#86868b] py-1.5">Нет событий</p>
        ) : selectedEvents.map((ge) => (
          <div key={ge.uid} className="flex items-start gap-3">
            <div className="w-1 self-stretch rounded-full bg-blue-400 shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="flex items-start justify-between gap-2">
                <p className="text-[14px] font-medium text-[#1d1d1f]">{ge.title}</p>
                {onCreateEvent && (
                  <button
                    type="button"
                    onClick={() => onCreateEvent(ge)}
                    className="flex items-center gap-1 shrink-0 px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-medium transition-colors"
                    title="Создать мероприятие в боте на основе этого события"
                  >
                    <Plus className="h-3 w-3" />Создать
                  </button>
                )}
              </div>
              <p className="text-[12.5px] text-[#545458] mt-0.5">
                {ge.isFullDay ? "Весь день" : new Date(ge.start).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}
                {ge.location ? ` · ${ge.location}` : ""}
              </p>
              {ge.description && (
                <p className="text-[12.5px] text-[#3a3a3c] mt-1 whitespace-pre-line">{ge.description}</p>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
