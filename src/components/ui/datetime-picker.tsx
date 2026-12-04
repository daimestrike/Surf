"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Clock, Check } from "lucide-react";
import { Floating } from "./floating";

/**
 * Выбор даты и времени в духе календаря: месяц сеткой и время списком.
 *
 * Значение — строка формата "ГГГГ-ММ-ДДTЧЧ:ММ" (то же, что у datetime-local),
 * так что снаружи ничего менять не нужно. Время по умолчанию показываем
 * получасовыми шагами: полный список минут менеджерам не нужен и пугает.
 */

const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const MONTHS = [
  "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
  "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь",
];
/** Для подписи «31 июля»: с числом месяц идёт в родительном падеже */
const MONTHS_OF = [
  "января", "февраля", "марта", "апреля", "мая", "июня",
  "июля", "августа", "сентября", "октября", "ноября", "декабря",
];

const pad = (n: number) => String(n).padStart(2, "0");

function parseValue(value: string): { date: Date | null; time: string } {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(value || "");
  if (!m) return { date: null, time: "" };
  return { date: new Date(+m[1], +m[2] - 1, +m[3]), time: `${m[4]}:${m[5]}` };
}

const compose = (date: Date, time: string) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${time}`;

/** Получасовые шаги — 48 вариантов на сутки */
const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${pad(Math.floor(i / 2))}:${pad((i % 2) * 30)}`);

/** Дни месяца с добивкой до целых недель, неделя начинается с понедельника */
function monthGrid(view: Date): Array<Date | null> {
  const first = new Date(view.getFullYear(), view.getMonth(), 1);
  const daysInMonth = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
  const lead = (first.getDay() + 6) % 7; // воскресенье в JS — 0, а у нас неделя с понедельника

  const cells: Array<Date | null> = Array(lead).fill(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(view.getFullYear(), view.getMonth(), d));
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

const sameDay = (a: Date | null, b: Date | null) =>
  !!a && !!b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

interface Props {
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
}

export function DateTimePicker({ value, onChange, required }: Props) {
  const parsed = useMemo(() => parseValue(value), [value]);
  const today = useMemo(() => new Date(), []);

  const [open, setOpen] = useState(false);
  const [view, setView] = useState<Date>(parsed.date ?? today);
  // null — режим не выбирали руками, тогда решает само значение
  const [exactChoice, setExactChoice] = useState<boolean | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const timesRef = useRef<HTMLDivElement>(null);

  // Точное время показываем, если в значении уже стоят некруглые минуты
  const exact = exactChoice ?? (!!parsed.time && !HALF_HOURS.includes(parsed.time));

  const toggleOpen = () => {
    // При открытии показываем месяц выбранной даты
    if (!open && parsed.date) setView(parsed.date);
    setOpen(v => !v);
  };

  // Закрываем по клику мимо и по Escape
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!boxRef.current?.contains(t) && !popRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Список времени показывает выбранный час, а не полуночь.
  // Прокручиваем только если выбранное время осталось за пределами видимой части,
  // иначе список дёргался бы после каждого клика.
  useEffect(() => {
    if (!open || exact) return;
    const box = timesRef.current;
    const item = box?.querySelector<HTMLElement>("[data-selected=true]");
    if (!box || !item) return;
    const top = item.offsetTop - box.offsetTop;
    if (top < box.scrollTop || top + item.offsetHeight > box.scrollTop + box.clientHeight) {
      box.scrollTop = top - box.clientHeight / 2 + item.offsetHeight / 2;
    }
  }, [open, exact, parsed.time]);

  const pickDay = (d: Date) => onChange(compose(d, parsed.time || "19:00"));
  const pickTime = (t: string) => onChange(compose(parsed.date ?? today, t));

  const label = parsed.date
    ? `${parsed.date.getDate()} ${MONTHS_OF[parsed.date.getMonth()]} ${parsed.date.getFullYear()}, ${parsed.time}`
    : "Выберите дату и время";

  return (
    <div className="relative" ref={boxRef}>
      <button
        type="button"
        onClick={toggleOpen}
        className={`h-10 w-full flex items-center gap-2 rounded-[12px] border bg-white/80 px-3 text-[14px] text-left transition-colors ${
          open ? "border-black/30 ring-2 ring-black/10" : "border-black/10 hover:border-black/20"
        } ${parsed.date ? "text-[#1d1d1f]" : "text-[#86868b]"}`}
      >
        <CalendarDays className="h-4 w-4 text-[#6e6e73] shrink-0" />
        <span className="flex-1 truncate">{label}</span>
      </button>

      {/* Значение для валидации формы: нативное поле, но скрытое */}
      <input
        tabIndex={-1}
        aria-hidden
        required={required}
        value={value}
        onChange={() => {}}
        className="sr-only absolute left-3 bottom-0 h-0 w-0 opacity-0"
      />

      {open && (
        // Окно выносится поверх формы: в модалке оно больше не обрезается
        // её прокруткой и у низа экрана открывается вверх
        <Floating
          anchor={boxRef}
          floatRef={popRef}
          width={320}
          className="rounded-2xl border border-black/[0.08] bg-white p-3 shadow-[0_12px_40px_rgba(0,0,0,0.16)]"
          style={{ animation: "pickerIn .14s ease-out both" }}
        >
          {/* Месяц */}
          <div className="flex items-center justify-between mb-2">
            <button
              type="button"
              onClick={() => setView(new Date(view.getFullYear(), view.getMonth() - 1, 1))}
              className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/5"
            >
              <ChevronLeft className="h-4 w-4 text-[#545458]" />
            </button>
            <span className="text-[13px] font-semibold text-[#1d1d1f]">
              {MONTHS[view.getMonth()]} {view.getFullYear()}
            </span>
            <button
              type="button"
              onClick={() => setView(new Date(view.getFullYear(), view.getMonth() + 1, 1))}
              className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-black/5"
            >
              <ChevronRight className="h-4 w-4 text-[#545458]" />
            </button>
          </div>

          {/* Дни недели */}
          <div className="grid grid-cols-7 mb-1">
            {WEEKDAYS.map(w => (
              <span key={w} className="text-center text-[10px] text-[#86868b] py-1">{w}</span>
            ))}
          </div>

          {/* Сетка дней */}
          <div className="grid grid-cols-7 gap-0.5">
            {monthGrid(view).map((d, i) => {
              if (!d) return <span key={i} />;
              const selected = sameDay(d, parsed.date);
              const isToday = sameDay(d, today);
              const past = d < new Date(today.getFullYear(), today.getMonth(), today.getDate());
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => pickDay(d)}
                  className={`h-8 rounded-lg text-[13px] transition-colors ${
                    selected
                      ? "bg-[#111] text-white font-semibold"
                      : isToday
                        ? "text-[#111] font-semibold hover:bg-black/6"
                        : past
                          ? "text-[#a1a1a6] hover:bg-black/5"
                          : "text-[#3a3a3c] hover:bg-black/6"
                  }`}
                >
                  {d.getDate()}
                </button>
              );
            })}
          </div>

          <div className="h-px bg-black/[0.06] my-2.5" />

          {/* Время */}
          <div className="flex items-center justify-between mb-1.5">
            <span className="flex items-center gap-1.5 text-[11px] font-medium text-[#545458]">
              <Clock className="h-3.5 w-3.5" />Время
            </span>
            <button
              type="button"
              onClick={() => setExactChoice(!exact)}
              className="text-[11px] text-[#545458] hover:text-[#111] underline underline-offset-2 transition-colors"
            >
              {exact ? "Получасами" : "Точное время"}
            </button>
          </div>

          {exact ? (
            <input
              type="time"
              value={parsed.time || "19:00"}
              onChange={e => e.target.value && pickTime(e.target.value)}
              className="h-9 w-full rounded-[10px] border border-black/10 bg-white px-3 text-[14px] focus:outline-none focus:ring-2 focus:ring-black/10"
            />
          ) : (
            <div ref={timesRef} className="max-h-[132px] overflow-y-auto grid grid-cols-4 gap-1 pr-0.5">
              {HALF_HOURS.map(t => (
                <button
                  key={t}
                  type="button"
                  onClick={() => pickTime(t)}
                  data-selected={parsed.time === t}
                  className={`h-8 rounded-lg text-[13px] transition-colors ${
                    parsed.time === t ? "bg-[#111] text-white font-semibold" : "text-[#3a3a3c] hover:bg-black/6"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => setOpen(false)}
            className="mt-2.5 h-9 w-full rounded-[10px] bg-[#111] text-white text-[13px] font-medium flex items-center justify-center gap-1.5 hover:bg-[#333] transition-colors"
          >
            <Check className="h-3.5 w-3.5" />Готово
          </button>
        </Floating>
      )}

      <style>{`
        @keyframes pickerIn {
          from { opacity: 0; transform: translateY(-4px); }
          to   { opacity: 1; transform: translateY(0); }
        }
      `}</style>
    </div>
  );
}
