"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Modal } from "@/components/ui/modal";
import { Plus, Edit2, Trash2, X, Calendar, Bot, BotOff, Sparkles, Loader2, CheckCircle, XCircle, Clock, ChevronDown, ChevronUp, Download, Megaphone, CalendarDays, ClipboardList, UserPlus, Search, MessageSquare, Ticket } from "lucide-react";
import { toMskInputValue, formatMsk } from "@/lib/msk";
import { PageHelp } from "@/components/ui/page-help";
import { type GoogleEvent } from "@/components/admin/google-calendar-view";
import { DateTimePicker } from "@/components/ui/datetime-picker";
import { ImageField } from "@/components/ui/image-field";
import { ProofView, type ProofFields } from "@/components/ui/proof-view";
import { Tip } from "@/components/ui/tip";
import { EventsAnalytics } from "@/components/admin/events-analytics";
import { AddParticipants } from "@/components/admin/add-participants";
import { WalkInQuick } from "@/components/admin/walk-in-quick";
import { useIsSuperAdmin } from "@/components/admin/role-context";
import Link from "next/link";
import { notify, ask, undoable } from "@/components/ui/feedback";
import { PageIcon } from "@/components/admin/page-icon";
import { useFocusTarget } from "@/components/admin/focus-target";

interface PendingReg extends ProofFields {
  createdAt: string;
  // Записанный вручную резидент мог ещё не подтвердить себя в боте — тогда ID нет
  user: { firstName: string; lastName: string | null; username: string | null; telegramId: string | null };
  event: { id: string; title: string };
}

interface Event {
  id: string; title: string; description: string; date: string;
  location: string | null; maxParticipants: number; imageUrl: string | null; isFree: boolean; price: number; paymentLink: string | null;
  paymentImage: string | null;
  calendarLink: string | null; isThisWeek: boolean; isThisMonth: boolean;
  isActive: boolean; showInBot: boolean; category: { name: string };
  /** Открытое: в боте может записаться кто угодно — гостем */
  isOpen: boolean;
  status: string; postponedFrom: string | null; statusNote: string; walkIns: number;
  guests: Array<{
    id: string; firstName: string; lastName: string | null; phone: string | null;
    note: string; status: string; addedBy: string; attended: boolean | null;
    /** Пришёл без записи — внесли после начала */
    walkIn: boolean;
    /** Записался сам через бота на открытое мероприятие */
    telegramId: string | null; username: string | null;
  }>;
  registrations: Array<ProofFields & {
    status: string;
    attended: boolean | null;
    walkIn: boolean;
    userId: string;
    user: { firstName: string; lastName: string | null; username: string | null; telegramId: string | null };
  }>;
  notes: EventNote[];
}

interface EventNote {
  id: string; registrationId: string | null; guestId: string | null;
  adminName: string; text: string; createdAt: string;
}

const emptyForm = {
  title: "", category: "", description: "", date: "", location: "",
  // Лимит мест по умолчанию выключен — «мест хватит всем»
  limitSeats: false, maxParticipants: "12",
  imageUrl: "",
  isFree: false, price: "",
  paymentImage: "",
  paymentLink: "", calendarLink: "",
  isThisWeek: false, isThisMonth: false, showInBot: true, isOpen: false,
  // active | postponed | cancelled — меняется только у существующего мероприятия
  status: "active", statusNote: "",
};

type FormType = typeof emptyForm;

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex items-center gap-2.5 cursor-pointer select-none">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative w-11 h-6 rounded-full transition-colors duration-200 ${checked ? "bg-[#1d1d1f]" : "bg-black/15"}`}
      >
        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform duration-200 ${checked ? "translate-x-5" : "translate-x-0"}`} />
      </button>
      <span className="text-[13px] text-[#3a3a3c]">{label}</span>
    </label>
  );
}

interface Group { chatId: string; title: string; }

/**
 * Лента мероприятий: сгруппированы по дням, дни — по месяцам.
 *
 * Плоский список шёл по возрастанию даты, поэтому первым делом менеджер видел
 * давно прошедшие мероприятия, а ближайшее пряталось в самом низу. Здесь
 * ближайшие сверху, прошедшие свёрнуты, а несколько мероприятий одного дня
 * стоят под одной датой — совпадения видно сразу.
 */
/**
 * Строка ленты: либо своё мероприятие клуба, либо событие из Google Calendar.
 *
 * Раньше Google-календарь висел отдельным виджетом под списком, и на странице
 * оказывалось два календаря сразу. Теперь всё идёт одной лентой в общем порядке
 * дат, а происхождение видно по оформлению строки.
 */
type FeedItem =
  | { kind: "club"; date: Date; ev: Event }
  | { kind: "google"; date: Date; ge: GoogleEvent };

interface FeedDay { key: string; date: Date; items: FeedItem[] }
interface FeedMonth { key: string; label: string; days: FeedDay[] }

function groupByMonth(list: FeedItem[]): FeedMonth[] {
  const months = new Map<string, FeedMonth>();

  for (const item of list) {
    const d = item.date;
    const mKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const dKey = `${mKey}-${String(d.getDate()).padStart(2, "0")}`;

    if (!months.has(mKey)) {
      // Собираем подпись сами: локаль отдаёт «август 2026 г.» — «г.» тут лишнее
      const monthName = d.toLocaleDateString("ru-RU", { month: "long" });
      months.set(mKey, {
        key: mKey,
        label: `${monthName[0].toUpperCase()}${monthName.slice(1)} ${d.getFullYear()}`,
        days: [],
      });
    }
    const month = months.get(mKey)!;

    const day = month.days.find(x => x.key === dKey);
    if (day) day.items.push(item);
    else month.days.push({ key: dKey, date: d, items: [item] });
  }

  return [...months.values()];
}

/**
 * Обложка мероприятия в списке. Без картинки — спокойная плашка с буквой:
 * пустой прямоугольник в ленте выглядел бы дырой.
 */
function Cover({ url, title }: { url: string | null; title: string }) {
  const [broken, setBroken] = useState(false);

  if (url && !broken) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt=""
        onError={() => setBroken(true)}
        className="w-14 h-14 rounded-[12px] object-cover shrink-0 bg-black/[0.04]"
      />
    );
  }

  return (
    <div className="w-14 h-14 rounded-[12px] shrink-0 bg-gradient-to-br from-black/[0.06] to-black/[0.02] flex items-center justify-center">
      <span className="text-[18px] font-semibold text-[#a1a1a6]">{title.trim()[0]?.toUpperCase() ?? "?"}</span>
    </div>
  );
}

/**
 * Событие из Google Calendar в ленте.
 *
 * Оформлено намеренно тише карточки мероприятия и пунктиром: это ещё не
 * мероприятие клуба — записаться на него нельзя и бот о нём не знает, пока
 * менеджер не заведёт его кнопкой.
 */
function GoogleRow({ ge, onCreate }: { ge: GoogleEvent; onCreate: (ge: GoogleEvent) => void }) {
  const time = ge.isFullDay
    ? "Весь день"
    : new Date(ge.start).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });

  return (
    <div className="flex items-center gap-3 rounded-2xl border border-dashed border-black/[0.12] bg-white/40 px-3 py-2.5 transition-colors hover:border-black/25 hover:bg-white/70">
      <div className="w-14 h-14 rounded-[12px] shrink-0 border border-dashed border-black/[0.12] flex items-center justify-center">
        <CalendarDays className="h-4 w-4 text-[#86868b]" />
      </div>

      <div className="flex-1 min-w-0">
        <p className="text-[14px] font-medium text-[#3a3a3c] truncate">{ge.title}</p>
        <p className="text-[12px] text-[#6e6e73] truncate mt-0.5">
          {[time, ge.location, "из Google Calendar"].filter(Boolean).join(" · ")}
        </p>
      </div>

      <Tip text="Завести мероприятие клуба на основе этого события — тогда о нём узнает бот">
        <button
          type="button"
          onClick={() => onCreate(ge)}
          className="shrink-0 flex items-center gap-1 rounded-lg px-2 sm:px-2.5 py-1.5 text-[12px] font-medium text-[#545458] hover:text-[#1d1d1f] hover:bg-black/[0.05] transition-colors"
          aria-label="Завести мероприятие клуба на основе этого события"
        >
          <Plus className="h-3.5 w-3.5 shrink-0" />
          {/* На узком экране подпись съедала ширину и название события обрезалось до «Пад…» */}
          <span className="hidden sm:inline">В мероприятия</span>
        </button>
      </Tip>
    </div>
  );
}

/** Отметка дня слева от карточек: число крупно, день недели под ним */
function DayMark({ date, isToday, count }: { date: Date; isToday: boolean; count: number }) {
  return (
    <div className="w-11 shrink-0 pt-1 text-center">
      <div
        className={`w-11 h-11 rounded-[12px] flex flex-col items-center justify-center leading-none ${
          isToday ? "bg-[#1d1d1f] text-white" : "bg-black/[0.04] text-[#1d1d1f]"
        }`}
      >
        <span className="text-[16px] font-semibold">{date.getDate()}</span>
        <span className={`text-[10px] uppercase mt-0.5 ${isToday ? "text-white/70" : "text-[#6e6e73]"}`}>
          {date.toLocaleDateString("ru-RU", { weekday: "short" })}
        </span>
      </div>
      {/* Два мероприятия в один день — не ошибка, но менеджер должен это заметить */}
      {count > 1 && (
        <span className="block text-[10px] text-amber-600 mt-1 font-medium">{count} шт.</span>
      )}
    </div>
  );
}

/** Заметки об одном участнике — лента у резидента и у гостя общая */
/**
 * Подтвердить участие, а мест не хватает — спросить, записать ли сверх лимита.
 * Бывает часто: записались все десять, двое не придут, ещё двое придут без записи
 */
async function patchOverLimit(url: string, body: Record<string, unknown>): Promise<Response> {
  const send = (extra: Record<string, unknown> = {}) =>
    fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, ...extra }) });
  const res = await send();
  if (res.status !== 409) return res;
  const data = await res.clone().json().catch(() => null);
  if (data?.code !== "seats" || !await ask(`Записать сверх лимита? ${data.error} Место добавится сверх нормы — лимит в мероприятии не меняется.`, { confirm: "Записать сверх лимита" })) return res;
  return send({ overLimit: true });
}

/** Конец сегодняшнего дня по Москве — миллисекунды */
function endOfTodayMsk(): number {
  const msk = new Date(Date.now() + 3 * 3600_000);
  return Date.UTC(msk.getUTCFullYear(), msk.getUTCMonth(), msk.getUTCDate() + 1) - 3 * 3600_000;
}

function notesFor(ev: Event, who: { kind: "reg" | "guest"; id: string }): EventNote[] {
  return ev.notes.filter(n => (who.kind === "reg" ? n.registrationId === who.id : n.guestId === who.id));
}

/**
 * Посещаемость мероприятия: сколько отмечено, кто был, кого не было.
 * Считаем по подтверждённым участникам — ожидающие оплаты в зал ещё не идут.
 */
function attendanceOf(ev: Event) {
  // Явка — среди записавшихся: пришедшие без записи считаются отдельно
  const all = [
    ...ev.registrations.filter(r => r.status === "paid" && !r.walkIn).map(r => r.attended),
    ...ev.guests.filter(g => g.status === "paid" && !g.walkIn).map(g => g.attended),
  ];
  const came = all.filter(a => a === true).length;
  const missed = all.filter(a => a === false).length;
  const marked = came + missed;
  return { total: all.length, came, missed, marked, percent: marked ? Math.round((came / marked) * 100) : null };
}

/** Поле новой заметки: растёт по мере набора, отправка по Ctrl/Cmd+Enter */
function NoteInput({ onSubmit }: { onSubmit: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  const send = async () => {
    const value = text.trim();
    if (!value || busy) return;
    setBusy(true);
    const ok = await onSubmit(value);
    setBusy(false);
    if (ok) setText("");
  };

  return (
    <div className="flex items-end gap-1.5">
      <Textarea
        value={text}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }}
        rows={1}
        placeholder="Заметка для сотрудников: о чём договорились, почему не дошёл, кого привёл"
        className="text-[12px] min-h-[32px] py-1.5"
      />
      <Button size="sm" className="h-7 shrink-0" disabled={busy || !text.trim()} onClick={send}>
        {busy ? "…" : "Добавить"}
      </Button>
    </div>
  );
}

export default function EventsPage() {
  const isSuper = useIsSuperAdmin();
  const viewParam = useSearchParams().get("view");
  const [view, setView] = useState<"list" | "past" | "analytics">(viewParam === "analytics" || viewParam === "past" ? viewParam : "list");
  const [events, setEvents] = useState<Event[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  // ?new=1 — пришли по отсылке «Создать мероприятие» из задачи: форма сразу открыта
  const [showForm, setShowForm] = useState(useSearchParams().get("new") === "1");
  const [editing, setEditing] = useState<Event | null>(null);
  const [form, setForm] = useState<FormType>(emptyForm);
  const [toggling, setToggling] = useState<string | null>(null);
  const [pendingRegs, setPendingRegs] = useState<PendingReg[]>([]);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [expandedParticipants, setExpandedParticipants] = useState<Set<string>>(new Set());
  const [eventsLoaded, setEventsLoaded] = useState(false);
  // ?event=<id> из поиска: раскрываем участников и прокручиваем к карточке
  const expandOne = useCallback((id: string) => setExpandedParticipants(prev => new Set(prev).add(id)), []);
  useFocusTarget("event", eventsLoaded, expandOne);
  // Чеки подтверждённых участников открываем поштучно — иначе список раздувается
  const [openProofs, setOpenProofs] = useState<Set<string>>(new Set());

  const toggleProof = (regId: string) =>
    setOpenProofs(prev => {
      const next = new Set(prev);
      if (!next.delete(regId)) next.add(regId);
      return next;
    });
  // Заметки об участниках — тоже поштучно: ключ «reg:<id>» или «guest:<id>»
  const [openNotes, setOpenNotes] = useState<Set<string>>(new Set());
  const toggleNotes = (key: string) =>
    setOpenNotes(prev => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const [aiText, setAiText] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [showAi, setShowAi] = useState(false);
  const [groups, setGroups] = useState<Group[]>([]);
  const [announceEvent, setAnnounceEvent] = useState<Event | null>(null);
  /** Мероприятие, в которое сейчас вручную добавляют участников. Держим id:
      после записи список перечитывается, и окно должно увидеть новых участников */
  const [addingToId, setAddingToId] = useState<string | null>(null);
  const addingTo = events.find(e => e.id === addingToId) ?? null;
  // «Пришли без записи» — то же окно, но каждому сразу «был»
  const [walkInToId, setWalkInToId] = useState<string | null>(null);
  const walkInTo = events.find(e => e.id === walkInToId) ?? null;
  const [announceChatId, setAnnounceChatId] = useState("");
  const [announcing, setAnnouncing] = useState(false);
  const [announceOk, setAnnounceOk] = useState(false);
  const [announceError, setAnnounceError] = useState("");
  const [googleEvents, setGoogleEvents] = useState<GoogleEvent[]>([]);
  const [loadingGoogle, setLoadingGoogle] = useState(true);
  const [googleError, setGoogleError] = useState("");
  const [googleIcsInput, setGoogleIcsInput] = useState("");
  const [showGoogleUrlForm, setShowGoogleUrlForm] = useState(false);
  const [savingGoogleUrl, setSavingGoogleUrl] = useState(false);

  /**
   * Собирает ленту из готовых карточек. Саму карточку рисует переданная
   * функция — здесь только раскладка по датам, поведение не меняется.
   */
  /** Сколько прошедших — для вкладки. Те же правила, что в ленте: строка Google, повторяющая наше мероприятие, не считается */
  const pastCount = (() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const club = new Set(events.map(e => `${new Date(e.date).toDateString()}|${e.title.trim().toLowerCase()}`));
    return events.filter(e => new Date(e.date) < todayStart).length
      + googleEvents.filter(ge => new Date(ge.start) < todayStart && !club.has(`${new Date(ge.start).toDateString()}|${ge.title.trim().toLowerCase()}`)).length;
  })();

  const renderFeed = (renderCard: (ev: Event) => React.ReactNode) => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayKey = todayStart.toDateString();

    // Мероприятие могло быть заведено из этого же события Google — тогда обе
    // строки в ленте не нужны. Совпадением считаем тот же день и то же название
    const alreadyClub = new Set(
      events.map(e => `${new Date(e.date).toDateString()}|${e.title.trim().toLowerCase()}`)
    );

    // Поиск по названию, месту, категории и описанию — по всем словам сразу.
    // При поиске прошедшие раскрываем: ищут чаще именно старое
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (...fields: Array<string | null | undefined>) => {
      if (words.length === 0) return true;
      const hay = fields.filter(Boolean).join(" ").toLowerCase();
      return words.every(w => hay.includes(w));
    };

    const items: FeedItem[] = [
      ...events
        .filter(ev => hit(ev.title, ev.location, ev.category.name, ev.description))
        .map((ev): FeedItem => ({ kind: "club", date: new Date(ev.date), ev })),
      ...googleEvents
        .filter(ge => !alreadyClub.has(`${new Date(ge.start).toDateString()}|${ge.title.trim().toLowerCase()}`))
        .filter(ge => hit(ge.title, ge.location, ge.description))
        .map((ge): FeedItem => ({ kind: "google", date: new Date(ge.start), ge })),
    ].sort((a, b) => a.date.getTime() - b.date.getTime());

    const upcoming = items.filter(i => i.date >= todayStart);
    // Прошедшие — свежими вверх: недавнее интереснее прошлогоднего
    const past = items.filter(i => i.date < todayStart).reverse();

    const section = (list: FeedItem[], dimmed = false) =>
      groupByMonth(list).map(month => (
        <div key={month.key} className="space-y-2.5">
          <div className="flex items-center gap-3 pt-2">
            <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[#6e6e73]">{month.label}</h3>
            <div className="flex-1 h-px bg-black/[0.06]" />
          </div>

          {month.days.map(day => (
            <div key={day.key} className={`flex gap-3 ${dimmed ? "opacity-60" : ""}`}>
              <DayMark date={day.date} isToday={day.date.toDateString() === todayKey} count={day.items.length} />
              <div className="flex-1 min-w-0 space-y-2.5">
                {day.items.map(item =>
                  item.kind === "club"
                    ? renderCard(item.ev)
                    : <GoogleRow key={item.ge.uid} ge={item.ge} onCreate={createFromGoogle} />
                )}
              </div>
            </div>
          ))}
        </div>
      ));

    return (
      <>
        {words.length > 0 && (view === "past" ? past.length === 0 : items.length === 0) && (
          <div className="text-center py-10 text-[13px] text-[#86868b]">
            По запросу «{search}» ничего не нашлось
          </div>
        )}

        {/* Прошедшие — своей вкладкой: их вдвое больше, чем предстоящих, и в общем списке они мешали */}
        {view === "past" ? (
          past.length > 0
            ? section(past)
            : words.length === 0 && (
                <div className="text-center py-10 text-[13px] text-[#86868b]">Прошедших мероприятий пока нет</div>
              )
        ) : (
          <>
            {upcoming.length > 0
              ? section(upcoming)
              : words.length === 0 && items.length > 0 && (
                  <div className="text-center py-10 text-[13px] text-[#86868b]">
                    Ближайших мероприятий нет — всё, что есть, уже прошло
                  </div>
                )}
            {/* Ищут чаще старое: если нашлось только в прошедших — подсказываем, где */}
            {words.length > 0 && past.length > 0 && (
              <button type="button" onClick={() => setView("past")}
                className="w-full rounded-xl border border-dashed border-black/[0.12] py-3 text-[13px] text-[#545458] hover:text-[#1d1d1f] hover:border-black/25 transition-colors">
                Ещё {past.length} в прошедших — показать
              </button>
            )}
          </>
        )}
      </>
    );
  };

  /** Показывает причину отказа сервера. Возвращает true, если запрос прошёл. */
  const checkOk = async (res: Response, what: string): Promise<boolean> => {
    if (res.ok) return true;
    let reason = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) reason = data.error;
    } catch { /* тело не JSON — оставляем код статуса */ }
    notify(`${what}\n\n${reason}`);
    return false;
  };

  const load = async () => {
    const [evRes, regRes, grRes] = await Promise.all([
      fetch("/api/events"),
      fetch("/api/registrations/pending"),
      fetch("/api/events/announcement-groups"),
    ]);
    if (evRes.ok) { setEvents(await evRes.json()); setEventsLoaded(true); }
    if (regRes.ok) setPendingRegs(await regRes.json());
    if (grRes.ok) { const g = await grRes.json(); setGroups(Array.isArray(g) ? g : []); }
    setLoading(false);
  };

  const loadGoogleEvents = async () => {
    setLoadingGoogle(true); setGoogleError("");
    try {
      const res = await fetch("/api/calendar/google");
      const data = await res.json();
      if (res.ok) {
        setGoogleEvents(Array.isArray(data) ? data : []);
      } else {
        setGoogleError(data.error || "Не удалось загрузить календарь");
      }
    } catch (e) {
      setGoogleError(String(e));
    }
    setLoadingGoogle(false);
  };

  const openGoogleUrlForm = async () => {
    const res = await fetch("/api/settings/bot");
    if (res.ok) {
      const data = await res.json();
      setGoogleIcsInput(data.googleCalendarIcsUrl || "");
    }
    setShowGoogleUrlForm(true);
  };

  const saveGoogleUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingGoogleUrl(true);
    await fetch("/api/settings/bot", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ googleCalendarIcsUrl: googleIcsInput.trim() }),
    });
    setSavingGoogleUrl(false);
    setShowGoogleUrlForm(false);
    loadGoogleEvents();
  };

  const handleAnnounce = async () => {
    if (!announceEvent || !announceChatId) return;
    setAnnouncing(true);
    setAnnounceError("");
    const res = await fetch(`/api/events/${announceEvent.id}/announce`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatId: announceChatId }),
    });
    setAnnouncing(false);
    if (res.ok) {
      setAnnounceOk(true);
      setTimeout(() => { setAnnounceEvent(null); setAnnounceOk(false); setAnnounceChatId(""); }, 1500);
      return;
    }
    // Раньше отказ Telegram проглатывался — модалка просто ничего не делала
    const data = await res.json().catch(() => null);
    setAnnounceError(data?.error || `Не удалось отправить (HTTP ${res.status})`);
  };

  const confirmReg = async (id: string, status: "paid" | "rejected") => {
    setConfirmingId(id);
    const res = await patchOverLimit(`/api/registrations/${id}`, { status });
    await checkOk(res, status === "paid" ? "Не удалось подтвердить заявку" : "Не удалось отклонить заявку");
    await load();
    setConfirmingId(null);
  };

  const deleteReg = async (regId: string) => {
    undoable("Участник убран из мероприятия", {
      url: `/api/registrations/${regId}`,
      hide: () => setEvents(list => list.map(e => ({ ...e, registrations: e.registrations.filter(r => r.id !== regId) }))),
      restore: () => { void load(); },
    });
  };

  const deleteGuest = async (ev: Event, guestId: string) => {
    undoable("Гость убран из мероприятия", {
      url: `/api/events/${ev.id}/guests/${guestId}`,
      hide: () => setEvents(list => list.map(e => e.id === ev.id ? { ...e, guests: e.guests.filter(g => g.id !== guestId) } : e)),
      restore: () => { void load(); },
    });
  };

  const confirmGuest = async (ev: Event, guestId: string) => {
    const res = await patchOverLimit(`/api/events/${ev.id}/guests/${guestId}`, { status: "paid" });
    if (!await checkOk(res, "Не удалось подтвердить гостя")) return;
    await load();
  };

  /**
   * Отметка посещения. Только для начавшихся мероприятий — до начала отмечать
   * некого. По этим отметкам строится посещаемость в аналитике
   */
  const setAttended = async (ev: Event, who: { kind: "reg"; id: string } | { kind: "guest"; id: string }, value: boolean | null) => {
    const url = who.kind === "reg" ? `/api/registrations/${who.id}` : `/api/events/${ev.id}/guests/${who.id}`;
    const res = await fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ attended: value }) });
    if (!await checkOk(res, "Не удалось отметить посещение")) return;
    await load();
  };

  /**
   * Две явные кнопки вместо переключателя по кругу: на входе отмечают людей
   * быстро и вслепую, и «нажми дважды, чтобы получилось „не был“» там не читается.
   * Повторный клик по выбранной снимает отметку — на случай промаха.
   */
  const AttendMark = ({ ev, who, value }: { ev: Event; who: { kind: "reg"; id: string } | { kind: "guest"; id: string }; value: boolean | null }) => {
    if (new Date(ev.date).getTime() > Date.now()) return null;
    const btn = (mine: boolean, label: string, onCls: string) => (
      <button
        onClick={() => setAttended(ev, who, value === mine ? null : mine)}
        title={value === mine ? "Нажмите ещё раз, чтобы снять отметку" : `Отметить «${label}»`}
        className={`text-[10px] px-1.5 py-0.5 transition-colors ${
          value === mine ? onCls : "bg-black/[0.04] text-[#86868b] hover:text-[#111] hover:bg-black/[0.07]"
        }`}
      >
        {label}
      </button>
    );
    return (
      <span className="inline-flex rounded-full overflow-hidden shrink-0 border border-black/[0.06]">
        {btn(true, "был", "bg-emerald-500 text-white")}
        {btn(false, "не был", "bg-red-500 text-white")}
      </span>
    );
  };

  const addNote = async (ev: Event, who: { kind: "reg" | "guest"; id: string }, text: string) => {
    const res = await fetch(`/api/events/${ev.id}/notes`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, ...(who.kind === "reg" ? { registrationId: who.id } : { guestId: who.id }) }),
    });
    if (!await checkOk(res, "Не удалось сохранить заметку")) return false;
    await load();
    return true;
  };

  const deleteNote = async (ev: Event, noteId: string) => {
    undoable("Заметка удалена", {
      url: `/api/events/${ev.id}/notes?noteId=${noteId}`,
      hide: () => setEvents(list => list.map(e => e.id === ev.id ? { ...e, notes: e.notes.filter(n => n.id !== noteId) } : e)),
      restore: () => { void load(); },
    });
  };

  /**
   * Заметки сотрудников об участнике: кнопка со счётчиком, под ней лента и поле.
   * Свёрнуто по умолчанию — список участников не должен превращаться в простыню.
   */
  const NotesMark = ({ ev, who }: { ev: Event; who: { kind: "reg" | "guest"; id: string } }) => {
    const key = `${who.kind}:${who.id}`;
    const count = notesFor(ev, who).length;
    return (
      <button
        onClick={() => toggleNotes(key)}
        title={count ? `Заметок: ${count}` : "Добавить заметку"}
        className={`text-[10px] px-1.5 py-0.5 rounded-full shrink-0 inline-flex items-center gap-1 transition-colors ${
          count ? "bg-sky-100 text-sky-700" : "bg-black/[0.05] text-[#86868b] hover:text-[#111]"
        }`}
      >
        <MessageSquare className="h-2.5 w-2.5" />{count || "заметка"}
      </button>
    );
  };

  const NotesPanel = ({ ev, who }: { ev: Event; who: { kind: "reg" | "guest"; id: string } }) => {
    const list = notesFor(ev, who);
    return (
      <div className="mt-1.5 pl-7 space-y-1.5">
        {list.map(n => (
          <div key={n.id} className="group flex items-start gap-2 rounded-[7px] bg-white/70 border border-black/[0.06] px-2.5 py-1.5">
            <div className="min-w-0 flex-1">
              <p className="text-[12px] text-[#3a3a3c] whitespace-pre-wrap break-words">{n.text}</p>
              <p className="text-[10px] text-[#86868b] mt-0.5">
                {n.adminName || "сотрудник"} · {new Date(n.createdAt).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" })}
              </p>
            </div>
            <button
              onClick={() => deleteNote(ev, n.id)}
              className="w-5 h-5 flex items-center justify-center rounded hover:bg-red-100 transition-colors shrink-0 opacity-0 group-hover:opacity-100"
              title="Удалить заметку"
            >
              <X className="h-3 w-3 text-red-400" />
            </button>
          </div>
        ))}
        <NoteInput onSubmit={text => addNote(ev, who, text)} />
      </div>
    );
  };

  const exportParticipants = (ev: Event) => {
    const paid = ev.registrations.filter(r => r.status === "paid");
    const paidGuests = ev.guests.filter(g => g.status === "paid");
    const mark = (a: boolean | null) => (a === true ? "был" : a === false ? "не пришёл" : "");
    const rows = [
      ["№", "Имя", "Фамилия", "Username", "Telegram ID", "Телефон", "Кто", "Запись", "Был"],
      ...paid.map((r, i) => [
        i + 1,
        r.user.firstName,
        r.user.lastName || "",
        r.user.username ? `@${r.user.username}` : "",
        r.user.telegramId ?? "",
        "",
        "резидент",
        r.walkIn ? "без записи" : "записался",
        mark(r.attended),
      ]),
      // Гости идут в том же файле: на входе список нужен целиком
      ...paidGuests.map((g, i) => [
        paid.length + i + 1,
        g.firstName,
        g.lastName || "",
        "",
        "",
        g.phone || "",
        g.note ? `гость · ${g.note}` : "гость",
        g.walkIn ? "без записи" : "записался",
        mark(g.attended),
      ]),
    ];
    const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const bom = "﻿";
    const blob = new Blob([bom + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${ev.title.replace(/[^а-яёa-z0-9]/gi, "_")}_участники.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  useEffect(() => { load(); loadGoogleEvents(); }, []);

  const openCreate = () => { setEditing(null); setForm(emptyForm); setShowForm(true); setShowAi(false); setAiText(""); };

  const handleAiFill = async () => {
    if (!aiText.trim()) return;
    setAiLoading(true);
    try {
      const r = await fetch("/api/events/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: aiText }),
      });
      const data = await r.json();
      if (data.error) { notify("ИИ не смог распознать текст. Попробуйте другой."); return; }
      setForm({
        title: data.title || "",
        category: data.category || "",
        description: data.description || "",
        date: data.date || "",
        location: data.location || "",
        limitSeats: Number(data.maxParticipants) > 0,
        maxParticipants: String(data.maxParticipants || 12),
        imageUrl: "",
        isFree: !!data.isFree,
        price: String(data.price || ""),
        paymentImage: "",
        paymentLink: data.paymentLink || "",
        calendarLink: "",
        isThisWeek: data.isThisWeek || false,
        isThisMonth: data.isThisMonth || false,
        showInBot: true, isOpen: false,
        status: "active", statusNote: "",
      });
      setShowAi(false);
    } finally {
      setAiLoading(false);
    }
  };
  const openEdit = (ev: Event) => {
    setEditing(ev);
    setForm({
      title: ev.title, category: ev.category.name, description: ev.description,
      date: toMskInputValue(ev.date), location: ev.location || "",
      limitSeats: ev.maxParticipants > 0,
      maxParticipants: String(ev.maxParticipants > 0 ? ev.maxParticipants : 12),
      imageUrl: ev.imageUrl || "",
      isFree: ev.isFree,
      price: ev.price > 0 ? String(ev.price) : "",
      paymentImage: ev.paymentImage || "",
      paymentLink: ev.paymentLink || "",
      calendarLink: ev.calendarLink || "", isThisWeek: ev.isThisWeek,
      isThisMonth: ev.isThisMonth, showInBot: ev.showInBot, isOpen: ev.isOpen,
      status: ev.status || "active", statusNote: ev.statusNote || "",
    });
    setShowForm(true);
  };

  const createFromGoogle = (ge: GoogleEvent) => {
    setEditing(null);
    setForm({
      title: ge.title, category: "", description: ge.description || "",
      date: toMskInputValue(ge.start), location: ge.location || "",
      limitSeats: false, maxParticipants: "12", imageUrl: "", isFree: false, price: "", paymentImage: "",
      paymentLink: "", calendarLink: "",
      isThisWeek: false, isThisMonth: false, showInBot: true, isOpen: false,
      status: "active", statusNote: "",
    });
    setShowForm(true);
    setShowAi(false);
    setAiText("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const method = editing ? "PATCH" : "POST";
    const url = editing ? `/api/events/${editing.id}` : "/api/events";
    const { status, statusNote, ...rest } = form;
    const payload = { ...rest, maxParticipants: form.limitSeats ? form.maxParticipants : 0, ...(editing ? { status, statusNote } : {}) };
    if (editing && status === "postponed" && !editing.postponedFrom && toMskInputValue(editing.date) === form.date) {
      notify("Для переноса поставьте новую дату — старая сохранится как дата до переноса");
      return;
    }
    if (editing && status === "cancelled" && editing.status !== "cancelled"
      && !await ask("Отменить мероприятие? Оно скроется в боте, напоминания участникам не уйдут. Участникам стоит написать самим.")) return;
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    // Форму не закрываем, если сохранить не удалось — иначе введённое пропадёт
    if (!await checkOk(res, "Не удалось сохранить мероприятие")) return;
    setShowForm(false);
    load();
  };

  const handleDelete = async (id: string) => {
    if (!await ask("Архивировать мероприятие?")) return;
    const res = await fetch(`/api/events/${id}`, { method: "DELETE" });
    if (!await checkOk(res, "Не удалось архивировать мероприятие")) return;
    load();
  };

  // Быстрый toggle «показывать в боте» прямо из карточки
  /** Открыть мероприятие для гостей в боте или закрыть обратно */
  const toggleOpen = async (ev: Event) => {
    setToggling(ev.id);
    const res = await fetch(`/api/events/${ev.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isOpen: !ev.isOpen }),
    });
    if (await checkOk(res, "Не удалось изменить запись гостей")) notify(ev.isOpen ? "Гости больше не смогут записаться в боте" : "Теперь в боте может записаться кто угодно — гостем");
    await load();
    setToggling(null);
  };

  /** Ссылка для гостей: открывает это мероприятие в клубном боте */
  const [botUsername, setBotUsername] = useState("");
  useEffect(() => {
    fetch("/api/events/guest-link").then(r => (r.ok ? r.json() : null)).then(d => setBotUsername(d?.username ?? "")).catch(() => {});
  }, []);
  const copyGuestLink = async (ev: Event) => {
    if (!botUsername) { notify("Не знаю @username клубного бота — он появится после перезапуска бота"); return; }
    const link = `https://t.me/${botUsername}?start=ev_${ev.id}`;
    try { await navigator.clipboard.writeText(link); notify("Ссылка для гостей скопирована"); }
    catch { window.prompt("Скопируйте ссылку:", link); }
  };

  const toggleBotVisibility = async (ev: Event) => {
    setToggling(ev.id);
    const res = await fetch(`/api/events/${ev.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ showInBot: !ev.showInBot }),
    });
    await checkOk(res, "Не удалось изменить видимость в боте");
    await load();
    setToggling(null);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <PageIcon />
            <h1 className="page-title">Мероприятия</h1>
            <PageHelp
              title="Мероприятия"
            description="Лента мероприятий клуба: ближайшие сверху, сгруппированы по дням. Отсюда же они попадают в бота и в анонсы для групп."
            sections={[
              { icon: "📆", title: "Как читать ленту", body: "Слева от карточек — число и день недели. Сегодняшний день выделен чёрным. Если в один день несколько мероприятий, они стоят под одной датой и рядом появляется пометка «2 шт.» — так видно накладки. Прошедшие — на своей вкладке «Прошедшие», свежие сверху." },
              { icon: "🖼", title: "Обложка", body: "Загрузите картинку в форме мероприятия — бот покажет её резиденту в карточке и приложит к анонсу в группе. Без картинки в списке стоит плашка с первой буквой названия." },
              { icon: "🎟", title: "Стоимость и бесплатные", body: "Сумма — отдельное поле, не надо писать её в описании: бот и ассистент называют её резиденту. Тумблер «Участие бесплатное» убирает реквизиты, а резидент записывается сразу — без чека и без вашего подтверждения." },
              { icon: "🤖", title: "Кнопки у карточки", body: "Зелёный робот — мероприятие видно резидентам в боте, серый перечёркнутый — скрыто (карточка тогда с пунктирной рамкой). Рупор — отправить анонс в группу. Карандаш — изменить, корзина — удалить. Наведите на любую, чтобы прочитать подсказку." },
              { icon: "✅", title: "Заявки и участники", body: "Заявки с чеками ждут вверху страницы, в блоке «Ожидают подтверждения». Число под карточкой («12 из 32») раскрывает список записавшихся — там же можно посмотреть чек и выгрузить список в Excel." },
              { icon: "➕", title: "Записать вручную", body: "Кнопка «Добавить» рядом со счётчиком мест записывает резидентов без бота — сразу участниками или со статусом «ждёт оплаты». Можно отметить нескольких за раз и по галочке сообщить им в боте." },
              { icon: "🙋", title: "Гости не из клуба", body: "В том же окне вкладка «Гость не из клуба» записывает человека без карточки резидента — друга, партнёра, спикера. Место он занимает, но клубные рассылки и подбор пар его не касаются." },
              { icon: "✨", title: "Создание через ИИ", body: "В форме нажмите «Заполнить с помощью ИИ» и вставьте текст анонса — название, дата, адрес, стоимость и признак бесплатного подставятся сами." },
            ]}
          />
          </div>
          <p className="text-[#545458] text-[13px] mt-0.5">
            {events.length} активных · {events.filter(e => e.showInBot).length} в боте
          </p>
        </div>
        <Button onClick={() => { setView("list"); openCreate(); }} className="gap-1.5">
          <Plus className="h-4 w-4" />Создать
        </Button>
      </div>

      <div className="flex gap-1 border-b border-black/[0.06]" role="group" aria-label="Вкладки мероприятий">
        <button type="button" onClick={() => setView("list")} aria-pressed={view === "list"} className={`px-4 py-2 text-[13px] border-b-2 ${view === "list" ? "border-[#111] font-medium" : "border-transparent text-[#636366]"}`}>Ближайшие</button>
        <button type="button" onClick={() => setView("past")} aria-pressed={view === "past"} className={`px-4 py-2 text-[13px] border-b-2 ${view === "past" ? "border-[#111] font-medium" : "border-transparent text-[#636366]"}`}>
          Прошедшие{pastCount > 0 ? <span className="ml-1 text-[#86868b] font-normal">{pastCount}</span> : null}
        </button>
        <button type="button" onClick={() => setView("analytics")} aria-pressed={view === "analytics"} className={`px-4 py-2 text-[13px] border-b-2 ${view === "analytics" ? "border-[#111] font-medium" : "border-transparent text-[#636366]"}`}>Аналитика</button>
      </div>
      {view === "analytics" ? <EventsAnalytics /> : <>
      {/* Поиск. Мероприятий десятки, а в прошедших — сотни строк */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#86868b]" />
        <Input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Поиск по названию, месту, категории…"
          className="pl-8"
        />
      </div>

      {/* Bot visibility legend */}
      <div className="flex items-center gap-4 text-[12px] text-[#545458]">
        <span className="flex items-center gap-1.5">
          <Bot className="h-3.5 w-3.5 text-emerald-600" />
          Показывается в боте
        </span>
        <span className="flex items-center gap-1.5">
          <BotOff className="h-3.5 w-3.5 text-[#86868b]" />
          Скрыто в боте
        </span>
      </div>

      {/* Форма открывается окном поверх страницы: список мероприятий длинный,
          и раньше ради правки последнего приходилось листать в самый верх */}
      <Modal
        open={showForm}
        onClose={() => setShowForm(false)}
        title={editing ? "Редактировать мероприятие" : "Новое мероприятие"}
        width="lg"
      >
        <div>
            {/* AI Fill block */}
            <div className="mb-4">
              {!showAi ? (
                <button
                  type="button"
                  onClick={() => setShowAi(true)}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-[10px] bg-violet-50 hover:bg-violet-100 text-violet-700 text-[13px] font-medium transition-colors"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Заполнить с помощью ИИ
                </button>
              ) : (
                <div className="rounded-[12px] border border-violet-200 bg-violet-50/60 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[13px] font-medium text-violet-700">
                      <Sparkles className="h-3.5 w-3.5" />
                      Вставьте текст о мероприятии
                    </span>
                    <button type="button" onClick={() => setShowAi(false)} className="text-violet-400 hover:text-violet-600">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <Textarea
                    value={aiText}
                    onChange={(e) => setAiText(e.target.value)}
                    placeholder="Вставьте пост из Telegram, заметку или любой текст с описанием мероприятия..."
                    rows={4}
                    className="bg-white text-[13px]"
                  />
                  <Button
                    type="button"
                    onClick={handleAiFill}
                    disabled={aiLoading || !aiText.trim()}
                    className="gap-2 bg-violet-600 hover:bg-violet-700"
                  >
                    {aiLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    {aiLoading ? "Распознаю..." : "Заполнить форму"}
                  </Button>
                </div>
              )}
            </div>

            <form onSubmit={handleSubmit} className="grid sm:grid-cols-2 gap-3.5">
              {([
                { label: "Название *", key: "title", required: true },
                { label: "Категория *", key: "category", required: true, placeholder: "Бизнес-завтрак" },
              ] as { label: string; key: keyof FormType; required?: boolean; placeholder?: string }[]).map(({ label, key, required, placeholder }) => (
                <div key={String(key)}>
                  <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">{label}</label>
                  <Input
                    value={form[key] as string}
                    onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                    required={required} placeholder={placeholder}
                  />
                </div>
              ))}
              <div className="sm:col-span-2">
                <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Описание *</label>
                <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} required />
              </div>
              <div>
                <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Дата и время *</label>
                <DateTimePicker value={form.date} onChange={(v) => setForm({ ...form, date: v })} required />
              </div>
              <div>
                <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Место</label>
                <Input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Адрес" />
              </div>
              <div className="sm:col-span-2">
                <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Обложка мероприятия</label>
                <ImageField
                  value={form.imageUrl}
                  onChange={(v) => setForm({ ...form, imageUrl: v })}
                  onError={(msg) => notify(msg)}
                  hint="Бот покажет её в карточке мероприятия и в анонсе для группы. JPG, PNG, WEBP или GIF, до 8 МБ."
                />
              </div>
              <div>
                <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Количество мест</label>
                <div className="flex items-center gap-3 h-10">
                  <Toggle
                    checked={form.limitSeats}
                    onChange={(v) => setForm({ ...form, limitSeats: v })}
                    label={form.limitSeats ? "Ограничено" : "Без ограничения"}
                  />
                  {form.limitSeats && (
                    <Input
                      type="number"
                      min="1"
                      value={form.maxParticipants}
                      onChange={(e) => setForm({ ...form, maxParticipants: e.target.value })}
                      className="w-24"
                    />
                  )}
                </div>
              </div>
              {/* Оплата — двумя способами: ссылкой и/или картинкой с QR-кодом.
                  У бесплатного мероприятия оплаты нет, поля прячем целиком */}
              <div className="sm:col-span-2 rounded-[12px] border border-black/[0.07] bg-black/[0.015] p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[12px] font-semibold text-[#3a3a3c]">Оплата</p>
                  <Toggle
                    checked={form.isFree}
                    onChange={(v) => setForm({ ...form, isFree: v })}
                    label="Участие бесплатное"
                  />
                </div>

                {form.isFree ? (
                  <p className="text-[11px] text-[#86868b]">
                    Резидент увидит кнопку «Записаться бесплатно» и попадёт в список участников сразу —
                    без чека и без подтверждения менеджером. Реквизиты и сумма для такого мероприятия не сохраняются.
                  </p>
                ) : (
                  <>
                    <div>
                      <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Стоимость участия, ₽</label>
                      <Input
                        inputMode="numeric"
                        value={form.price}
                        onChange={(e) => setForm({ ...form, price: e.target.value.replace(/\D/g, "") })}
                        placeholder="например 5000"
                        className="font-mono"
                      />
                      <p className="text-[11px] text-[#86868b] mt-1">
                        Бот и ассистент называют эту сумму резиденту. Оставьте пустым — скажут «стоимость уточняется».
                      </p>
                    </div>
                    <div>
                      <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Ссылка на оплату</label>
                      <Input value={form.paymentLink} onChange={(e) => setForm({ ...form, paymentLink: e.target.value })} placeholder="https://..." />
                    </div>
                    <div>
                      <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Картинка с QR-кодом или реквизитами</label>
                      <ImageField
                        value={form.paymentImage}
                        onChange={(v) => setForm({ ...form, paymentImage: v })}
                        onError={(msg) => notify(msg)}
                        hint="QR-код или реквизиты картинкой. JPG, PNG, WEBP или GIF, до 8 МБ."
                      />
                    </div>
                    <p className="text-[11px] text-[#86868b]">
                      Можно оставить только ссылку, только картинку или и то и другое.
                      Если не заполнить ничего — резидент отправит заявку, а участие подтвердит менеджер.
                    </p>
                  </>
                )}
              </div>
              <div className="sm:col-span-2">
                <label className="text-[12px] font-medium text-[#545458] mb-1.5 block">Google Календарь</label>
                <Input value={form.calendarLink} onChange={(e) => setForm({ ...form, calendarLink: e.target.value })} placeholder="https://calendar.google.com/..." />
              </div>
              <div className="sm:col-span-2 flex flex-wrap gap-5 pt-1">
                <Toggle checked={form.showInBot} onChange={(v) => setForm({ ...form, showInBot: v })} label="Показывать в боте" />
                <Toggle checked={form.isOpen} onChange={(v) => setForm({ ...form, isOpen: v })} label="Открытое — гости запишутся сами в боте" />
                <Toggle checked={form.isThisWeek} onChange={(v) => setForm({ ...form, isThisWeek: v })} label="На этой неделе" />
                <Toggle checked={form.isThisMonth} onChange={(v) => setForm({ ...form, isThisMonth: v })} label="На этот месяц" />
              </div>
              {/* Отмена и перенос — только у созданного мероприятия: они попадают в отчёт аналитики */}
              {editing && (
                <div className="sm:col-span-2 rounded-xl border border-black/[0.08] p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[12px] font-medium text-[#545458] mr-1">Статус</span>
                    {([
                      ["active", "Проходит по плану"],
                      ["postponed", "Перенесено"],
                      ["cancelled", "Отменено"],
                    ] as const).map(([v, l]) => (
                      <button
                        key={v} type="button" onClick={() => setForm({ ...form, status: v })}
                        className={`h-7 px-3 rounded-full text-[12px] border transition-colors ${
                          form.status === v
                            ? v === "cancelled" ? "bg-red-600 text-white border-red-600" : v === "postponed" ? "bg-amber-500 text-white border-amber-500" : "bg-[#111] text-white border-[#111]"
                            : "bg-white border-black/10 text-[#3a3a3c] hover:bg-black/[0.03]"
                        }`}
                      >{l}</button>
                    ))}
                  </div>
                  {form.status === "postponed" && (
                    <p className="text-[12px] text-[#6e6e73]">
                      {editing.postponedFrom
                        ? `Перенесено с ${formatMsk(editing.postponedFrom)}. Новая дата — в поле «Дата и время» выше.`
                        : "Поставьте новую дату в поле «Дата и время» выше — нынешняя сохранится как дата до переноса."}
                    </p>
                  )}
                  {form.status === "cancelled" && (
                    <p className="text-[12px] text-[#6e6e73]">Отменённое скрывается в боте, напоминания не уходят, в посещаемость не идёт — в отчёте будет списком отмен.</p>
                  )}
                  {form.status !== "active" && (
                    <Input value={form.statusNote} onChange={(e) => setForm({ ...form, statusNote: e.target.value })} placeholder="Причина — для отчёта (необязательно)" maxLength={500} />
                  )}
                </div>
              )}
              <div className="sm:col-span-2 flex gap-2 justify-end pt-1">
                <Button type="button" variant="outline" onClick={() => setShowForm(false)}>Отмена</Button>
                <Button type="submit">Сохранить</Button>
              </div>
            </form>
        </div>
      </Modal>

      {/* Ожидают подтверждения */}
      <div className="space-y-2">
        <h2 className="font-semibold text-[15px] text-[#1d1d1f] flex items-center gap-2">
          <Clock className="h-4 w-4 text-amber-500" />
          Ожидают подтверждения
          {pendingRegs.length > 0 && (
            <span className="ml-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 text-[11px] font-semibold">{pendingRegs.length}</span>
          )}
        </h2>
        {pendingRegs.length === 0 && !loading && (
          <p className="text-[13px] text-[#86868b] py-2">Нет заявок, ожидающих подтверждения</p>
        )}
          {pendingRegs.map((reg) => (
            <Card key={reg.id} className="border-amber-200 bg-amber-50/40">
              <CardContent className="p-4">
                <div className="flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <span className="font-semibold text-[13px] text-[#1d1d1f]">
                        {reg.user.firstName} {reg.user.lastName || ""}
                      </span>
                      {reg.user.username && (
                        <span className="text-[12px] text-[#545458]">@{reg.user.username}</span>
                      )}
                    </div>
                    <p className="text-[12px] text-[#545458] mb-2">📌 {reg.event.title}</p>
                    <p className="text-[11px] text-[#86868b]">
                      {new Date(reg.createdAt).toLocaleString("ru-RU")}
                      {reg.user.telegramId ? ` · TG: ${reg.user.telegramId}` : " · ещё не в боте"}
                    </p>
                    <ProofView reg={reg} />
                  </div>
                  <div className="flex flex-col gap-2 shrink-0">
                    <button
                      onClick={() => confirmReg(reg.id, "paid")}
                      disabled={confirmingId === reg.id}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-medium transition-colors disabled:opacity-50"
                    >
                      {confirmingId === reg.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle className="h-3.5 w-3.5" />}
                      Подтвердить
                    </button>
                    <button
                      onClick={() => confirmReg(reg.id, "rejected")}
                      disabled={confirmingId === reg.id}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] bg-white border border-red-200 hover:bg-red-50 text-red-600 text-[12px] font-medium transition-colors disabled:opacity-50"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Отклонить
                    </button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <div className="w-7 h-7 rounded-full border-2 border-[#1d1d1f] border-t-transparent animate-spin" />
        </div>
      ) : (
        <div className="space-y-2.5">
          {renderFeed((ev) => {
            // Гость занимает место наравне с резидентом
            // Пришедшие без записи мест не занимают — они отдельным списком
            const paidGuests = ev.guests.filter((g) => g.status === "paid" && !g.walkIn).length;
            const pendingGuests = ev.guests.filter((g) => g.status !== "paid");
            const paid = ev.registrations.filter((r) => r.status === "paid" && !r.walkIn).length + paidGuests;
            const walkInRegs = ev.registrations.filter((r) => r.status === "paid" && r.walkIn);
            const walkInGuests = ev.guests.filter((g) => g.walkIn);
            // Список «без записи» открыт с дня мероприятия: на входе вносят ещё до начала
            const started = ev.status !== "cancelled" && new Date(ev.date).getTime() <= endOfTodayMsk();
            const limited = ev.maxParticipants > 0;
            const spots = ev.maxParticipants - paid;
            const fill = limited ? Math.min(100, Math.round((paid / ev.maxParticipants) * 100)) : 0;
            const isToggling = toggling === ev.id;

            return (
              <Card
                key={ev.id}
                data-focus={ev.id}
                className={`group transition-shadow duration-200 hover:shadow-[0_4px_28px_rgba(0,0,0,0.08)] ${
                  // Скрытое в боте раньше глушилось прозрачностью и переставало
                  // читаться. Пунктир заметен не меньше, а текст остаётся чётким
                  !ev.showInBot ? "border-dashed border-black/15" : ""
                }`}
              >
                <CardContent className="p-3.5">
                  <div className="flex items-start gap-3.5">
                    <Cover url={ev.imageUrl} title={ev.title} />

                    <div className="flex-1 min-w-0">
                      {/* Название и действия в одной строке: действия тише названия */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <h3 className="font-semibold text-[15px] text-[#1d1d1f] truncate">{ev.title}</h3>
                            {ev.status === "cancelled" && (
                              <span className="text-[11px] px-1.5 py-0.5 rounded bg-red-50 text-red-600 shrink-0" title={ev.statusNote || undefined}>отменено</span>
                            )}
                            {ev.status === "postponed" && (
                              <span className="text-[11px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 shrink-0" title={ev.statusNote || undefined}>
                                перенесено{ev.postponedFrom ? ` с ${new Date(ev.postponedFrom).toLocaleDateString("ru-RU", { day: "numeric", month: "short", timeZone: "Europe/Moscow" })}` : ""}
                              </span>
                            )}
                            {!ev.showInBot && ev.status !== "cancelled" && (
                              <span className="text-[11px] px-1.5 py-0.5 rounded bg-black/[0.06] text-[#6e6e73] shrink-0">скрыто</span>
                            )}
                          </div>

                          {/* Одна строка вместо шести чипов. Даты здесь нет —
                              она уже стоит отметкой дня слева */}
                          <p className="text-[12px] text-[#6e6e73] mt-0.5 truncate">
                            {[
                              // Только время: дата уже стоит отметкой дня слева.
                              // formatMsk строит именно дату и время вместе, поэтому здесь он не подходит
                              new Date(ev.date).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" }),
                              ev.category.name,
                              ev.location,
                              ev.isFree ? "бесплатно" : ev.price > 0 ? `${ev.price.toLocaleString("ru-RU")} ₽` : null,
                            ].filter(Boolean).join(" · ")}
                          </p>
                          {ev.isOpen && ev.status !== "cancelled" && (
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                              <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 text-violet-700 px-2 py-0.5 font-medium">
                                <Ticket className="h-3 w-3" />Открытое — гости записываются в боте
                              </span>
                              <button type="button" onClick={() => copyGuestLink(ev)} className="text-[#545458] hover:text-[#111] underline underline-offset-2">
                                ссылка для гостей
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <Tip text={ev.isOpen ? "Закрыть запись для гостей" : "Открыть для гостей: в боте сможет записаться кто угодно"}>
                            <button
                              onClick={() => toggleOpen(ev)}
                              disabled={isToggling}
                              aria-label={ev.isOpen ? "Закрыть для гостей" : "Открыть для гостей"}
                              aria-pressed={ev.isOpen}
                              className={`w-8 h-8 flex items-center justify-center rounded-[9px] transition-colors ${
                                ev.isOpen ? "text-violet-600 bg-violet-50 hover:bg-violet-100" : "text-[#a1a1a6] hover:bg-black/[0.05]"
                              } ${isToggling ? "opacity-50" : ""}`}
                            >
                              <Ticket className="h-4 w-4" />
                            </button>
                          </Tip>
                          <Tip text={ev.showInBot ? "Скрыть от резидентов в боте" : "Показать резидентам в боте"}>
                            <button
                              onClick={() => toggleBotVisibility(ev)}
                              disabled={isToggling}
                              aria-label={ev.showInBot ? "Скрыть в боте" : "Показать в боте"}
                              className={`w-8 h-8 flex items-center justify-center rounded-[9px] transition-colors ${
                                ev.showInBot ? "text-emerald-600 hover:bg-emerald-50" : "text-[#a1a1a6] hover:bg-black/[0.05]"
                              } ${isToggling ? "opacity-50" : ""}`}
                            >
                              {isToggling
                                ? <div className="w-3.5 h-3.5 rounded-full border-2 border-current border-t-transparent animate-spin" />
                                : ev.showInBot ? <Bot className="h-4 w-4" /> : <BotOff className="h-4 w-4" />}
                            </button>
                          </Tip>

                          {groups.length > 0 && (
                            <Tip text="Отправить анонс в группу">
                              <button
                                onClick={() => { setAnnounceEvent(ev); setAnnounceChatId(groups[0].chatId); setAnnounceOk(false); setAnnounceError(""); }}
                                aria-label="Объявить в группе"
                                className="w-8 h-8 flex items-center justify-center rounded-[9px] text-[#86868b] hover:text-blue-600 hover:bg-blue-50 transition-colors"
                              >
                                <Megaphone className="h-4 w-4" />
                              </button>
                            </Tip>
                          )}

                          {isSuper && (
                            <Tip text="Опрос участникам: как прошло">
                              <Link
                                href={`/surveys?new=1&eventId=${ev.id}`}
                                aria-label="Опрос участникам"
                                className="w-8 h-8 flex items-center justify-center rounded-[9px] text-[#86868b] hover:text-violet-600 hover:bg-violet-50 transition-colors"
                              >
                                <ClipboardList className="h-4 w-4" />
                              </Link>
                            </Tip>
                          )}

                          <Tip text="Изменить мероприятие">
                            <button
                              onClick={() => openEdit(ev)}
                              aria-label="Редактировать"
                              className="w-8 h-8 flex items-center justify-center rounded-[9px] text-[#86868b] hover:text-[#1d1d1f] hover:bg-black/[0.05] transition-colors"
                            >
                              <Edit2 className="h-4 w-4" />
                            </button>
                          </Tip>
                          <Tip text="Удалить вместе с записями">
                            <button
                              onClick={() => handleDelete(ev.id)}
                              aria-label="Удалить"
                              className="w-8 h-8 flex items-center justify-center rounded-[9px] text-[#d8d8dc] hover:text-red-600 hover:bg-red-50 transition-colors"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </Tip>
                        </div>
                      </div>

                      {ev.description && (
                        <p className="text-[13px] text-[#545458] line-clamp-1 mt-1.5">{ev.description}</p>
                      )}

                      {/* Места: полоса только там, где есть лимит */}
                      <div className="mt-2.5 flex items-center gap-2.5">
                        {limited && (
                          <div className="h-1.5 flex-1 max-w-[160px] bg-black/[0.06] rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all duration-500 ${
                                fill >= 90 ? "bg-red-500" : fill >= 60 ? "bg-amber-400" : "bg-emerald-500"
                              }`}
                              style={{ width: `${fill}%` }}
                            />
                          </div>
                        )}
                        <button
                          onClick={() => setExpandedParticipants(prev => {
                            const next = new Set(prev);
                            next.has(ev.id) ? next.delete(ev.id) : next.add(ev.id);
                            return next;
                          })}
                          className="flex items-center gap-1 text-[12px] text-[#6e6e73] hover:text-[#1d1d1f] transition-colors"
                        >
                          {limited
                            ? `${paid} из ${ev.maxParticipants}${spots > 0 ? "" : " · мест нет"}`
                            : `${paid} записались`}
                          {paidGuests > 0 && <span className="text-[#c8c8c8]"> · гостей {paidGuests}</span>}
                          {pendingGuests.length > 0 && (
                            <span className="text-amber-600"> · ждут оплаты {pendingGuests.length}</span>
                          )}
                          {(paid > 0 || ev.guests.length > 0) && (expandedParticipants.has(ev.id)
                            ? <ChevronUp className="h-3 w-3" />
                            : <ChevronDown className="h-3 w-3" />)}
                        </button>

                        {/* Записать может не только бот: половина участников
                            договаривается голосом, в личке или платит наличными */}
                        <Tip text="Добавить участников вручную">
                          <button
                            onClick={() => { setAddingToId(ev.id); setExpandedParticipants(prev => new Set(prev).add(ev.id)); }}
                            className="flex items-center gap-1 text-[12px] text-[#6e6e73] hover:text-[#1d1d1f] transition-colors"
                          >
                            <UserPlus className="h-3.5 w-3.5" />Добавить
                          </button>
                        </Tip>
                      </div>

                      <div>

                        {/* Список участников */}
                        {expandedParticipants.has(ev.id) && (paid > 0 || ev.guests.length > 0) && (
                          <div className="mt-2 space-y-1">
                            <div className="flex items-center justify-between mb-1.5">
                              <span className="text-[10px] uppercase tracking-wide text-[#86868b] font-medium">Участники</span>
                              <button
                                onClick={() => exportParticipants(ev)}
                                className="flex items-center gap-1 text-[10px] text-[#545458] hover:text-[#1d1d1f] transition-colors"
                                title="Скачать список в Excel/CSV"
                              >
                                <Download className="h-3 w-3" />Excel
                              </button>
                            </div>

                            {/* Посещаемость: видна, как только появилась первая отметка */}
                            {(() => {
                              const a = attendanceOf(ev);
                              if (a.marked === 0) return null;
                              return (
                                <div className="flex items-center gap-2 flex-wrap mb-1.5 px-2.5 py-1.5 rounded-[7px] bg-black/[0.03]">
                                  <span className="text-[11px] font-medium text-[#1d1d1f]">Явка {a.percent}%</span>
                                  <span className="text-[11px] text-emerald-700">был{a.came === 1 ? "" : "и"}: {a.came}</span>
                                  <span className="text-[11px] text-red-600">не пришли: {a.missed}</span>
                                  {a.marked < a.total && (
                                    <span className="text-[11px] text-[#86868b]">не отмечено: {a.total - a.marked}</span>
                                  )}
                                  <div className="flex-1 min-w-[60px] h-1.5 rounded-full bg-black/[0.06] overflow-hidden">
                                    <div className="h-full bg-emerald-500 transition-all" style={{ width: `${a.percent}%` }} />
                                  </div>
                                </div>
                              );
                            })()}
                            {ev.registrations
                              .filter(r => r.status === "paid" && !r.walkIn)
                              .map((r, i) => (
                                <div key={r.id} className="text-[12px] text-[#3a3a3c] bg-black/3 rounded-[7px] px-2.5 py-1.5">
                                  <div className="flex items-center gap-2">
                                    <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center text-[10px] font-semibold shrink-0">{i + 1}</span>
                                    <span className="font-medium flex-1">{r.user.firstName} {r.user.lastName || ""}</span>
                                    {r.user.username && <span className="text-[#86868b]">@{r.user.username}</span>}
                                    <AttendMark ev={ev} who={{ kind: "reg", id: r.id }} value={r.attended} />
                                    <NotesMark ev={ev} who={{ kind: "reg", id: r.id }} />
                                    {r.hasProof && (
                                      <button
                                        onClick={() => toggleProof(r.id)}
                                        className="text-[10px] text-[#545458] hover:text-[#111] underline underline-offset-2 transition-colors shrink-0"
                                      >
                                        {openProofs.has(r.id) ? "скрыть чек" : "чек"}
                                      </button>
                                    )}
                                    <button
                                      onClick={() => deleteReg(r.id)}
                                      className="w-5 h-5 flex items-center justify-center rounded hover:bg-red-100 transition-colors shrink-0"
                                      title="Убрать участника"
                                    >
                                      <X className="h-3 w-3 text-red-400" />
                                    </button>
                                  </div>
                                  {/* Чек остаётся доступен и после подтверждения оплаты */}
                                  {openProofs.has(r.id) && (
                                    <div className="mt-1.5 pl-7"><ProofView reg={r} compact /></div>
                                  )}
                                  {openNotes.has(`reg:${r.id}`) && <NotesPanel ev={ev} who={{ kind: "reg", id: r.id }} />}
                                </div>
                              ))}

                            {/* Гости — люди не из клуба. Нумерация продолжает
                                общий список: на входе он один */}
                            {ev.guests.filter(g => !g.walkIn).map((g, i) => {
                              const number = ev.registrations.filter(r => r.status === "paid" && !r.walkIn).length + i + 1;
                              const waiting = g.status !== "paid";
                              return (
                                <div key={g.id} className={`text-[12px] rounded-[7px] px-2.5 py-1.5 ${
                                  waiting ? "bg-amber-50/70 text-[#7a6438]" : "bg-black/3 text-[#3a3a3c]"
                                }`}>
                                  <div className="flex items-center gap-2">
                                    <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-semibold shrink-0 ${
                                      waiting ? "bg-amber-100 text-amber-700" : "bg-black/[0.06] text-[#545458]"
                                    }`}>
                                      {waiting ? "·" : number}
                                    </span>
                                    <span className="font-medium flex-1 truncate">
                                      {g.firstName} {g.lastName || ""}
                                      <span className="ml-1.5 text-[10px] uppercase tracking-wide text-[#86868b]">гость{g.addedBy === "бот" ? " · сам через бота" : ""}</span>
                                    </span>
                                    {g.username && <span className="text-[#86868b] shrink-0">@{g.username}</span>}
                                    {g.phone && <span className="text-[#86868b] shrink-0">{g.phone}</span>}
                                    {!waiting && <AttendMark ev={ev} who={{ kind: "guest", id: g.id }} value={g.attended} />}
                                    <NotesMark ev={ev} who={{ kind: "guest", id: g.id }} />
                                    {waiting && (
                                      <button
                                        onClick={() => confirmGuest(ev, g.id)}
                                        className="text-[10px] text-emerald-700 hover:underline underline-offset-2 shrink-0"
                                      >
                                        подтвердить
                                      </button>
                                    )}
                                    <button
                                      onClick={() => deleteGuest(ev, g.id)}
                                      className="w-5 h-5 flex items-center justify-center rounded hover:bg-red-100 transition-colors shrink-0"
                                      title="Убрать гостя"
                                    >
                                      <X className="h-3 w-3 text-red-400" />
                                    </button>
                                  </div>
                                  {g.note && <p className="pl-7 text-[11px] text-[#86868b] truncate">{g.note}</p>}
                                  {openNotes.has(`guest:${g.id}`) && <NotesPanel ev={ev} who={{ kind: "guest", id: g.id }} />}
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* Пришли без записи — второй список, открывается с начала мероприятия.
                            Поимённо: видно, кто приходит, не записавшись, и как часто */}
                        {started && (
                          <div className="mt-2 rounded-[9px] border border-dashed border-black/10 px-2.5 py-2 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                              <span className="text-[10px] uppercase tracking-wide text-[#86868b] font-medium">
                                Пришли без записи{walkInRegs.length + walkInGuests.length + ev.walkIns > 0 ? ` · ${walkInRegs.length + walkInGuests.length + ev.walkIns}` : ""}
                              </span>
                              <WalkInQuick eventId={ev.id} registrations={ev.registrations} onSaved={load} />
                              <button
                                onClick={() => setWalkInToId(ev.id)}
                                className="text-[12px] text-[#545458] hover:text-[#1d1d1f] underline underline-offset-2 transition-colors"
                              >
                                несколько сразу
                              </button>
                              <WalkIns ev={ev} onSaved={load} />
                            </div>
                            {walkInRegs.map(r => (
                              <div key={r.id} className="text-[12px] text-[#3a3a3c] bg-black/3 rounded-[7px] px-2.5 py-1.5">
                                <div className="flex items-center gap-2">
                                  <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center text-[10px] shrink-0" title="Был">✓</span>
                                  <span className="font-medium flex-1">{r.user.firstName} {r.user.lastName || ""}</span>
                                  {r.user.username && <span className="text-[#86868b]">@{r.user.username}</span>}
                                  <NotesMark ev={ev} who={{ kind: "reg", id: r.id }} />
                                  <button onClick={() => deleteReg(r.id)} title="Убрать из пришедших"
                                    className="w-5 h-5 flex items-center justify-center rounded hover:bg-red-100 transition-colors shrink-0">
                                    <X className="h-3 w-3 text-red-400" />
                                  </button>
                                </div>
                                {openNotes.has(`reg:${r.id}`) && <NotesPanel ev={ev} who={{ kind: "reg", id: r.id }} />}
                              </div>
                            ))}
                            {walkInGuests.map(g => (
                              <div key={g.id} className="text-[12px] text-[#3a3a3c] bg-black/3 rounded-[7px] px-2.5 py-1.5">
                                <div className="flex items-center gap-2">
                                  <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center text-[10px] shrink-0" title="Был">✓</span>
                                  <span className="font-medium flex-1 truncate">
                                    {g.firstName} {g.lastName || ""}
                                    <span className="ml-1.5 text-[10px] uppercase tracking-wide text-[#86868b]">гость</span>
                                  </span>
                                  {g.phone && <span className="text-[#86868b] shrink-0">{g.phone}</span>}
                                  <NotesMark ev={ev} who={{ kind: "guest", id: g.id }} />
                                  <button onClick={() => deleteGuest(ev, g.id)} title="Убрать из пришедших"
                                    className="w-5 h-5 flex items-center justify-center rounded hover:bg-red-100 transition-colors shrink-0">
                                    <X className="h-3 w-3 text-red-400" />
                                  </button>
                                </div>
                                {g.note && <p className="pl-7 text-[11px] text-[#86868b] truncate">{g.note}</p>}
                                {openNotes.has(`guest:${g.id}`) && <NotesPanel ev={ev} who={{ kind: "guest", id: g.id }} />}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                  </div>
                </CardContent>
              </Card>
            );
          })}

          {events.length === 0 && (
            <div className="flex flex-col items-center py-16 text-[#86868b]">
              <div className="w-14 h-14 rounded-full bg-black/4 flex items-center justify-center mb-3">
                <Calendar className="h-6 w-6" />
              </div>
              <p className="text-[14px]">Нет мероприятий</p>
            </div>
          )}
        </div>
      )}
      {/* конец ленты */}

      {/* Google Calendar — здесь только сам источник: события из него идут в общей ленте выше */}
      <div className="space-y-2 pt-2">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold text-[15px] text-[#1d1d1f] flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-blue-500" />
            Google Calendar
            <Badge variant="secondary">только просмотр</Badge>
          </h2>
          {googleError !== "not_configured" && !loadingGoogle && !showGoogleUrlForm && (
            <button type="button" onClick={openGoogleUrlForm} className="text-[12px] text-[#545458] hover:text-[#1d1d1f] transition-colors">
              Изменить ссылку
            </button>
          )}
        </div>

        {showGoogleUrlForm || googleError === "not_configured" ? (
          <div className="space-y-1.5">
            <form onSubmit={saveGoogleUrl} className="flex flex-col sm:flex-row gap-2">
              <Input
                value={googleIcsInput}
                onChange={(e) => setGoogleIcsInput(e.target.value)}
                placeholder="https://calendar.google.com/calendar/ical/.../private-.../basic.ics"
                className="flex-1"
                autoFocus
              />
              <div className="flex gap-2 shrink-0">
                <Button type="submit" size="sm" disabled={savingGoogleUrl || !googleIcsInput.trim()} className="gap-1.5">
                  {savingGoogleUrl && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Подключить
                </Button>
                {googleError !== "not_configured" && (
                  <Button type="button" variant="outline" size="sm" onClick={() => setShowGoogleUrlForm(false)}>Отмена</Button>
                )}
              </div>
            </form>
            <p className="text-[11px] text-[#86868b]">
              Приватная ссылка из Google Calendar: Настройки календаря → Интеграция → «Секретный адрес в формате iCal».
            </p>
          </div>
        ) : loadingGoogle ? (
          <p className="flex items-center gap-2 py-1 text-[13px] text-[#6e6e73]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Загружаем события…
          </p>
        ) : googleError ? (
          <p className="text-[13px] text-red-500 py-2">{googleError}</p>
        ) : googleEvents.length === 0 ? (
          <p className="text-[13px] text-[#6e6e73] py-1">Нет предстоящих событий в календаре</p>
        ) : (
          <p className="text-[13px] text-[#6e6e73] py-1">
            Событий в календаре: <b className="font-medium text-[#3a3a3c]">{googleEvents.length}</b>. Они показаны
            в ленте выше пунктиром — там же можно завести из них мероприятие клуба.
          </p>
        )}
      </div>

      {/* Announce modal */}
      {announceEvent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-sm px-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-4">
            <div className="flex items-center justify-between">
              <p className="font-semibold text-[14px] text-[#111]">Анонс в группе</p>
              <button onClick={() => setAnnounceEvent(null)} className="w-6 h-6 flex items-center justify-center rounded-full bg-black/5 hover:bg-black/10">
                <X className="h-3.5 w-3.5 text-[#4a4a4f]" />
              </button>
            </div>
            <p className="text-[13px] text-[#3f3f44]">
              Бот опубликует анонс <b className="text-[#111]">«{announceEvent.title}»</b> в выбранной группе.
            </p>
            {groups.length > 1 ? (
              <select
                value={announceChatId}
                onChange={e => setAnnounceChatId(e.target.value)}
                className="h-9 w-full rounded-xl border border-black/10 bg-white/80 px-3 text-[13px] text-[#111] focus:outline-none"
              >
                {groups.map(g => <option key={g.chatId} value={g.chatId}>{g.title}</option>)}
              </select>
            ) : (
              <div className="bg-black/[0.03] rounded-xl px-3 py-2 text-[13px] text-[#3f3f44]">
                {groups[0]?.title}
              </div>
            )}
            {announceError && (
              <p className="text-[12px] text-red-600 bg-red-50 border border-red-100 rounded-xl px-3 py-2">
                {announceError}
              </p>
            )}
            <div className="flex gap-2 justify-end">
              <button onClick={() => setAnnounceEvent(null)} className="px-4 py-2 rounded-xl text-[13px] text-[#3f3f44] hover:bg-black/5">Отмена</button>
              <button
                onClick={handleAnnounce}
                disabled={announcing || announceOk}
                className="flex items-center gap-2 px-4 py-2 rounded-xl text-[13px] font-medium bg-[#111] text-white hover:bg-[#333] disabled:opacity-50 transition-colors"
              >
                {announcing ? <div className="w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin" /> : <Megaphone className="h-4 w-4" />}
                {announceOk ? "Опубликовано!" : "Опубликовать"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Ручная запись участников */}
      <AddParticipants
        event={addingTo}
        registrations={addingTo?.registrations ?? []}
        guests={addingTo?.guests ?? []}
        onClose={() => setAddingToId(null)}
        onDone={load}
      />
      <AddParticipants
        walkIn
        event={walkInTo}
        registrations={walkInTo?.registrations ?? []}
        guests={walkInTo?.guests ?? []}
        onClose={() => setWalkInToId(null)}
        onDone={load}
      />
      </>}
    </div>
  );
}

/**
 * Счётчик пришедших без записи, чьих имён не знаем (известных вносят поимённо). Сохраняем с задержкой: на входе жмут «+»
 * по одному на человека, и запрос на каждое нажатие не нужен.
 */
function WalkIns({ ev, onSaved }: { ev: Event; onSaved: () => void }) {
  // Своё состояние — источник правды после монтирования: перезагрузка списка
  // посреди серии нажатий «+» не должна откатывать счётчик назад
  const [value, setValue] = useState(ev.walkIns);
  const [state, setState] = useState<"idle" | "saving" | "error">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const change = (next: number) => {
    const n = Math.max(0, Math.min(10_000, next));
    setValue(n);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      setState("saving");
      const res = await fetch(`/api/events/${ev.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ walkIns: n }),
      }).catch(() => null);
      setState(res?.ok ? "idle" : "error");
      if (res?.ok) onSaved();
    }, 700);
  };

  return (
    <div className="flex items-center gap-2 text-[12px] text-[#545458]" title="Если имён не знаете — просто сколько человек пришло без записи">
      <span>ещё без имени</span>
      <div className="flex items-center rounded-lg border border-black/10 bg-white/80">
        <button type="button" onClick={() => change(value - 1)} disabled={value === 0} aria-label="Меньше"
          className="w-6 h-6 flex items-center justify-center hover:bg-black/[0.04] disabled:opacity-30 rounded-l-lg">−</button>
        <input
          type="number" min={0} inputMode="numeric" value={value}
          onChange={e => change(parseInt(e.target.value || "0", 10) || 0)}
          aria-label="Пришли без записи, без имени"
          className="w-10 h-6 text-center tabular-nums bg-transparent text-[#1d1d1f] focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
        />
        <button type="button" onClick={() => change(value + 1)} aria-label="Больше"
          className="w-6 h-6 flex items-center justify-center hover:bg-black/[0.04] rounded-r-lg">+</button>
      </div>
      {state === "saving" && <span className="text-[11px] text-[#86868b]">сохраняем…</span>}
      {state === "error" && <span className="text-[11px] text-red-600">не сохранилось</span>}
    </div>
  );
}
