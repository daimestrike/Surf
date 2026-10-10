"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import {
  Users, MessageSquare, TrendingUp,
  ArrowRight, Bell, Clock, Send, Repeat2, Zap,
  Play, Pause, SkipForward, SkipBack, Volume2, CalendarDays,
  Coffee, Activity, ExternalLink,
} from "lucide-react";
import { formatDate } from "@/lib/utils";
import { useMusicPlayer } from "@/components/admin/music-context";
import { PageHelp } from "@/components/ui/page-help";
import { CardLink, useCards } from "@/components/admin/pipeline/card-provider";
import { useNow } from "@/components/admin/pipeline/types";
import { Inbox } from "lucide-react";
import { GoogleCalendarView, type GoogleEvent } from "@/components/admin/google-calendar-view";
import { UPTIME_STATUS_URL, type UptimeStatus } from "@/lib/uptime";
import { pickPainting, paintingUrl, type Painting } from "@/lib/paintings";

interface InboxItem {
  key: string; tone: "critical" | "warn" | "info"; title: string; sub: string;
  card?: { kind: "lead" | "user"; id: string }; href?: string;
}

interface DashboardData {
  inbox: InboxItem[];
  /** Резиденты — у кого членство оплачено на сегодня */
  payingResidents: number;
  /** Все в клубе: и платящие, и без членства, и должники */
  clubTotal: number;
  upcomingRegistrations: number;
  upcomingEventsCount: number;
  needsManagerDialogs: number;
  /** Чеки от лидов, ждущие подтверждения менеджера */
  leadsWaiting?: number;
  /** Пары Квантум Кофе, по которым менеджер ещё не решил */
  coffeeWaiting?: number;
  /** Резиденты, у которых членство кончается в ближайшие две недели или уже кончилось */
  membershipDue?: Array<{
    id: string; firstName: string; lastName: string | null; username: string | null;
    phone: string | null; paidUntil: string | null; tariff: { title: string } | null;
  }>;
  membershipDueCount?: number;
  upcomingEvents: Array<{
    id: string; title: string; date: string; maxParticipants: number;
    registrations: Array<{ status: string }>; guests: Array<{ status: string }>;
    category: { name: string };
  }>;
  recentRegistrations: Array<{
    id: string; status: string; proofFileId: string | null;
    user: { firstName: string; lastName: string | null };
    event: { title: string };
  }>;
  recentDialogs: Array<{
    id: string; status: string; updatedAt: string;
    user: { firstName: string; lastName: string | null; username: string | null };
    messages: Array<{ text: string; fromBot: boolean }>;
  }>;
  recentUsers: Array<{
    id: string; firstName: string; lastName: string | null;
    username: string | null; telegramId: string; createdAt: string; status: string;
  }>;
  broadcasts: Array<{
    id: string; name: string; status: string; totalSent: number;
    scheduleType: string; nextRunAt: string | null; recurringDesc: string | null;
  }>;
  adminName: string;
  pipeline?: PipelineStats;
  tasksByStaff?: StaffTasks[];
  taskScope?: { all: boolean; linked: boolean };
}

interface PipelineStats {
  newWeek: number; inWork: number; approved: number; awaitingPayment: number;
  paidWeek: number; rejectedWeek: number; onboarding: number;
}
interface StaffTasks { id: string | null; name: string; open: number; overdue: number }


const BROADCAST_ICON: Record<string, React.ElementType> = {
  immediate: Send, scheduled: Clock, recurring: Repeat2, trigger: Zap,
};
const BROADCAST_STATUS: Record<string, string> = {
  draft: "Черновик", scheduled: "Запланировано", armed: "Ждёт события",
  running: "Идёт", completed: "Завершено", paused: "Пауза",
};
const BROADCAST_VARIANT: Record<string, "secondary" | "warning" | "default" | "success" | "destructive"> = {
  draft: "secondary", scheduled: "warning", armed: "warning",
  running: "default", completed: "success", paused: "destructive",
};

/** Статус диалога — те же названия, что на странице «Диалоги» */
const DIALOG_STATUS: Record<string, { label: string; variant: "secondary" | "warning" | "default" | "success" | "destructive" }> = {
  needs_manager: { label: "Ждёт", variant: "destructive" },
  manager: { label: "Менеджер", variant: "default" },
  closed: { label: "Закрыт", variant: "secondary" },
  bot: { label: "Бот", variant: "secondary" },
};

/** Сегодняшнее показываем временем, остальное — датой: иначе прошлая неделя выглядит как «сегодня» */
function formatWhen(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString("ru-RU", sameYear ? { day: "2-digit", month: "2-digit" } : { day: "2-digit", month: "2-digit", year: "2-digit" });
}

/** «1 диалог ждёт», «2 диалога ждут», «5 диалогов ждут» */
function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10, mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

const FLOWERS = ["🌸", "🌺", "🌻", "🌼", "🌷", "💐", "🪷", "🌹", "🏵️", "🌝"];

function getDailyFlower() {
  const start = new Date(new Date().getFullYear(), 0, 0);
  const day = Math.floor((Date.now() - start.getTime()) / 86_400_000);
  return FLOWERS[day % FLOWERS.length];
}

function isFemaleName(name: string) {
  const first = name.trim().split(/\s+/)[0].toLowerCase();
  return first.endsWith("а") || first.endsWith("я");
}

function getGreeting(name: string, h: number) {
  let salutation: string;
  if (h >= 5 && h < 11)       salutation = "Доброе утро";
  else if (h >= 11 && h < 17) salutation = "Добрый день";
  else if (h >= 17 && h < 21) salutation = "Добрый вечер";
  else                          salutation = "Доброй ночи";

  const firstName = name.trim().split(/\s+/)[0];
  const heart = isFemaleName(name) ? " 🤍" : "";
  const flower = getDailyFlower();
  return `${salutation}, ${firstName}${heart} ${flower}`;
}

function getClock() {
  const d = new Date();
  const h = d.getHours();
  let greeting: string;
  if (h >= 5 && h < 11)       greeting = "☀️ Доброе утро";
  else if (h >= 11 && h < 13) greeting = "☕ Кофе? Ланч?";
  else if (h >= 13 && h < 17) greeting = "👋 Добрый день";
  else if (h >= 17 && h < 21) greeting = "🌆 Добрый вечер!";
  else if (h >= 21 && h < 24) greeting = "🌙 Вечерняя работа?";
  else                         greeting = "🐦 Ночной ред булл?";
  return {
    date: d.toLocaleDateString("ru-RU", { day: "2-digit", month: "short", year: "numeric" }).toUpperCase(),
    time: d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
    weekday: d.toLocaleDateString("ru-RU", { weekday: "long" }),
    greeting,
  };
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [clock, setClock] = useState(getClock());
  const [error, setError] = useState("");
  const [playerVisible, setPlayerVisible] = useState(false);
  const [googleEvents, setGoogleEvents] = useState<GoogleEvent[]>([]);
  const [loadingGoogle, setLoadingGoogle] = useState(true);
  const [googleError, setGoogleError] = useState("");
  const [uptime, setUptime] = useState<UptimeStatus | null>(null);
  // Картина в шапке — новая при каждой загрузке. Выбираем после монтирования,
  // чтобы серверный и клиентский рендер не разошлись
  const [painting, setPainting] = useState<Painting | null>(null);
  useEffect(() => { setPainting(pickPainting()); }, []);
  const { track: currentTrack, isPlaying, progress, togglePlay, prev: prevTrack, next: nextTrack, seekTo } = useMusicPlayer();
  // Действие в карточке (подтвердили чек, закрыли задачу) сразу убирает строку из входящих
  const { version } = useCards();

  useEffect(() => {
    const load = async () => {
      try {
        const r = await fetch("/api/dashboard");
        if (r.status === 401) { setError("Сессия истекла — перезайдите в систему."); return; }
        if (!r.ok) { setError(`Не удалось загрузить дашборд: HTTP ${r.status}`); return; }
        setError("");
        setData(await r.json());
      } catch (e) {
        // Сетевой сбой на фоновом обновлении не стираем уже показанные данные
        setError(`Нет связи с сервером: ${e}`);
      }
    };
    load();
    const t = setInterval(load, 30_000);

    // Состояние бота по UptimeRobot. Ответ на сервере кэшируется на минуту,
    // поэтому спрашиваем в том же ритме, что и остальной дашборд
    const loadUptime = async () => {
      try {
        const r = await fetch("/api/uptime");
        if (r.ok) setUptime(await r.json());
      } catch {
        // Не достучались до своего же сервера — карточка останется ссылкой
      }
    };
    loadUptime();
    const u = setInterval(loadUptime, 60_000);
    const c = setInterval(() => setClock(getClock()), 10_000);

    const loadGoogle = async () => {
      setLoadingGoogle(true); setGoogleError("");
      try {
        const res = await fetch("/api/calendar/google");
        const gData = await res.json();
        if (res.ok) setGoogleEvents(Array.isArray(gData) ? gData : []);
        else setGoogleError(gData.error || "Не удалось загрузить календарь");
      } catch (e) {
        setGoogleError(String(e));
      }
      setLoadingGoogle(false);
    };
    loadGoogle();

    return () => { clearInterval(t); clearInterval(c); clearInterval(u); };
     
  }, [version]);


  if (!data) return error ? (
    <div className="bg-red-50 border border-red-100 rounded-xl px-4 py-3 text-[12px] text-red-600">
      {error}
    </div>
  ) : (
    <div className="flex items-center justify-center h-64">
      <div className="w-6 h-6 rounded-full border-2 border-[#111] border-t-transparent animate-spin" />
    </div>
  );

  return (
    <div className="space-y-0">

      {/* ── HERO ─────────────────────────────────────────────────────── */}
      <div className="relative rounded-2xl overflow-hidden mb-5 border border-[#111]" style={{ height: 200 }}>
        {/* Painting layer */}
        <div
          className="absolute inset-0 bg-cover bg-center bg-[#1a1a1a] transition-opacity duration-500"
          style={{ backgroundImage: painting ? `url('${paintingUrl(painting)}')` : undefined, opacity: isPlaying ? 0 : 1 }}
        />
        {/* Album art layer */}
        <div
          className="absolute inset-0 bg-cover bg-center transition-opacity duration-500"
          style={{ backgroundImage: `url('${currentTrack.cover}')`, opacity: isPlaying ? 1 : 0 }}
        />
        {/* Overlay */}
        <div className="absolute inset-0 bg-gradient-to-b from-black/55 via-black/40 to-black/70" />

        {/* Rotated date */}
        <div className="absolute left-0 top-0 bottom-0 w-10 flex items-center justify-center border-r border-white/10 z-10">
          <span className="font-heading font-bold text-[9px] text-white/40 tracking-widest uppercase"
            style={{ writingMode: "vertical-rl", transform: "rotate(180deg)" }}>
            {clock.date}
          </span>
        </div>
        {/* Rotated time */}
        <div className="absolute right-0 top-0 bottom-0 w-10 flex items-center justify-center border-l border-white/10 z-10">
          <span className="font-heading font-bold text-[9px] text-white/40 tracking-widest"
            style={{ writingMode: "vertical-rl" }}>
            {clock.time}
          </span>
        </div>

        {/* Center */}
        <div className="relative z-10 h-full flex flex-col items-center justify-center mx-10 text-center">
          {isPlaying ? (
            <div className="flex flex-col items-center gap-1">
              <p className="font-playfair italic font-bold text-white text-[38px] md:text-[52px] leading-none tracking-[-0.01em]">
                {currentTrack.title}
              </p>
              <p className="text-white/50 text-[12px] tracking-widest uppercase font-medium mt-1">
                {currentTrack.artist}
              </p>
              {/* Progress bar */}
              <div className="w-48 h-0.5 bg-white/20 rounded-full mt-3 overflow-hidden">
                <div className="h-full bg-white/70 rounded-full transition-all duration-300" style={{ width: `${progress}%` }} />
              </div>
            </div>
          ) : (
            <>
              <p className="text-white/60 text-[13px] tracking-[0.12em] uppercase font-medium mb-2">
                {clock.weekday}
              </p>
              <p className="font-playfair italic font-bold text-white leading-[0.95] text-[40px] md:text-[56px] tracking-[-0.01em]">
                {data.adminName ? getGreeting(data.adminName, new Date().getHours()) : clock.greeting}
              </p>
            </>
          )}
        </div>

        {/* Подпись к картине — как на странице входа. Прячется под жёлтой плашкой */}
        {painting && !isPlaying && data.needsManagerDialogs === 0 && (
          <button type="button" onClick={() => setPainting(p => pickPainting(p))} title="Другая картина"
            className="absolute bottom-2 left-12 z-10 text-[9px] text-white/35 hover:text-white/70 tracking-wide transition-colors">
            {painting.artist} · {painting.title} · {painting.year}
          </button>
        )}

        {/* Alert */}
        {data.needsManagerDialogs > 0 && (
          <Link href="/dialogs"
            className="absolute bottom-0 left-0 right-0 z-10 flex items-center justify-center gap-2 bg-[#FFE600] text-[#111] text-[11px] font-bold px-4 py-2 hover:opacity-90 transition-opacity">
            <span className="w-1.5 h-1.5 rounded-full bg-[#111] animate-pulse" />
            {data.needsManagerDialogs} {plural(data.needsManagerDialogs, "диалог", "диалога", "диалогов")}{" "}
            {plural(data.needsManagerDialogs, "ждёт", "ждут", "ждут")} ответа менеджера
            <ArrowRight className="h-3 w-3" />
          </Link>
        )}
      </div>

      {/* ── CONTENT AREA ─────────────────────────────────────────────── */}
      <div className="space-y-3">
        <div className="flex justify-end items-center gap-2">
          {!playerVisible && (
            <button onClick={() => setPlayerVisible(true)} className="text-[11px] text-[#bbb] hover:text-[#111] transition-colors" title="Показать плеер">
              🎵
            </button>
          )}
          <a
            href="/guide.html"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[11px] font-medium text-[#999] hover:text-[#111] transition-colors border border-[#e8e8e8] hover:border-[#111] rounded-full px-3 py-1"
          >
            Инструкция
          </a>
          <PageHelp
            title="Дашборд"
            description="Рабочий стол на сегодня: сначала то, что ждёт решения, затем цифры воронки, задачи сотрудников и ближайшие продления."
            sections={[
              { icon: "📥", title: "Требует действия", body: "Под плитками — всё, что ждёт менеджера: чеки, встречи, верификации, неотправленные счета, задачи, продления. Клик по строке открывает карточку прямо здесь." },
              { icon: "🟡", title: "Плитки", body: "Ждут ответа — диалоги, где резидент написал и ждёт менеджера. Пары на решение — Квантум Кофе подобрал пары, но знакомства не отправлены. Эти две желтеют, когда есть чем заняться. Резидентов — те, у кого членство оплачено на сегодня; под числом — сколько всего людей в клубе, включая не заведших членство и должников. Записей — на будущие мероприятия." },
              { icon: "📈", title: "Воронка", body: "Сколько заявок на каждом этапе прямо сейчас и что случилось за неделю: новые, оплатившие, отказы. «Внедрение» — новички, у которых идёт период адаптации." },
              { icon: "👥", title: "Задачи по сотрудникам", body: "У кого сколько открытых задач и сколько просрочено. Ассистент видит только свою строку. Клик ведёт в раздел «Задачи»." },
              { icon: "💳", title: "Продления", body: "У кого членство кончается в ближайшие две недели или уже кончилось. Клик открывает карточку — продлить можно прямо там." },
              { icon: "📅", title: "Мероприятия и календарь", body: "Ближайшие мероприятия клуба с заполненностью и события из Google Calendar (только просмотр)." },
              { icon: "🎵", title: "Плеер, инструкция, мониторинг", body: "Кнопка с нотой включает фоновую музыку, «Инструкция» открывает руководство. Состояние бота по UptimeRobot — в самом низу: пока всё работает, оно не должно отвлекать." },
            ]}
          />
        </div>

        {/* Плитки: две про «ждёт вас», две про состояние клуба */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { icon: MessageSquare, value: data.needsManagerDialogs,   label: "Ждут ответа",     href: "/dialogs", alert: true,  hint: "диалогов с резидентами" },
            { icon: Coffee,        value: data.coffeeWaiting ?? 0,    label: "Пары на решение", href: "/coffee",  alert: true,  hint: "знакомства ещё не отправлены" },
            // Резиденты — только те, кто платит; остальные в клубе — в подсказке
            { icon: Users,         value: data.payingResidents,       label: "Резидентов",      href: "/users?who=paying", alert: false, hint: `платят · всего в клубе ${data.clubTotal}` },
            { icon: TrendingUp,    value: data.upcomingRegistrations, label: "Записей",         href: "/events",  alert: false, hint: "на будущие мероприятия" },
          ].map(({ icon: Icon, value, label, href, alert, hint }) => (
            <Link key={label} href={href} className="block group" title={hint}>
              <div className={`rounded-2xl p-4 transition-all ${
                alert && value > 0
                  ? "bg-[#FFE600] hover:bg-[#f5db00]"
                  : "surface hover:-translate-y-px hover:shadow-[0_2px_6px_rgba(0,0,0,0.07),0_10px_28px_rgba(0,0,0,0.05)]"
              }`}>
                <Icon className={`h-4 w-4 mb-2 ${alert && value > 0 ? "text-[#111]" : "text-[#c7c7cc]"}`} />
                <p className="font-heading font-bold text-[28px] text-[#111] tracking-[-0.03em] leading-none">{value}</p>
                <p className={`text-[10px] font-medium uppercase tracking-wider mt-1.5 ${alert && value > 0 ? "text-[#111]/60" : "text-[#8e8e93]"}`}>{label}</p>
                <p className={`text-[9px] mt-0.5 ${alert && value > 0 ? "text-[#111]/40" : "text-[#c7c7cc]"}`}>{hint}</p>
              </div>
            </Link>
          ))}
        </div>

        {/* Входящие: всё, что ждёт решения, одним списком. Строка открывает
            карточку поверх дашборда */}
        <InboxList items={data.inbox ?? []} />

        {/* Воронка и задачи: где деньги и кто чем занят */}
        <div className="grid lg:grid-cols-2 gap-3">
          <PipelineCard p={data.pipeline} />
          <TasksByStaff rows={data.tasksByStaff ?? []} scope={data.taskScope} />
        </div>

        {/* Продления и мероприятия: ближайшие деньги и ближайшие даты */}
        <div className="grid lg:grid-cols-2 gap-3">
          <MembershipDue items={data.membershipDue ?? []} total={data.membershipDueCount ?? 0} />
          <div className="surface overflow-hidden">
            <div className="surface-head">
              <p className="font-heading font-bold text-[13px] text-[#111]">Ближайшие мероприятия</p>
              <Link href="/events" className="flex items-center gap-1 text-[10px] text-[#999] hover:text-[#111] transition-colors uppercase tracking-wider">
                Все <ArrowRight className="h-2.5 w-2.5" />
              </Link>
            </div>
            <div className="p-3 space-y-2">
              {data.upcomingEvents.length === 0
                ? <p className="text-[11px] text-[#ccc] text-center py-4">Нет запланированных</p>
                : data.upcomingEvents.map(ev => {
                    // Гость занимает такое же место, как резидент — считаем вместе,
                    // иначе дашборд расходится с лентой мероприятий и с ботом
                    const paid = ev.registrations.filter(r => r.status === "paid").length
                      + (ev.guests ?? []).filter(g => g.status === "paid").length;
                    const fill = ev.maxParticipants > 0
                      ? Math.min(100, Math.round(paid / ev.maxParticipants * 100))
                      : 0;
                    return (
                      <Link key={ev.id} href="/events"
                        className="block border border-[#f0f0f0] hover:border-[#111] rounded-lg p-3 transition-colors">
                        <div className="flex items-start justify-between gap-2 mb-1">
                          <span className="font-medium text-[12px] text-[#111] leading-tight">{ev.title}</span>
                          <span className="shrink-0 text-[9px] bg-[#111] text-white rounded-full px-2 py-0.5">{ev.category.name}</span>
                        </div>
                        <p className="text-[10px] text-[#999] mb-2 uppercase tracking-wide">{formatDate(ev.date)}</p>
                        <div className="h-0.5 bg-[#f0f0f0] rounded-full overflow-hidden">
                          <div className="h-full bg-[#FFE600] rounded-full" style={{ width: `${fill}%` }} />
                        </div>
                        <p className="text-[9px] text-[#bbb] mt-1">{paid} / {ev.maxParticipants}</p>
                      </Link>
                    );
                  })}
            </div>
          </div>
        </div>

        {/* Календарь и диалоги */}
        <div className="grid lg:grid-cols-2 gap-3">
          {googleError !== "not_configured" && (
            <div className="surface overflow-hidden">
              <div className="surface-head">
                <p className="font-heading font-bold text-[13px] text-[#111] flex items-center gap-1.5">
                  <CalendarDays className="h-3.5 w-3.5 text-blue-500" />
                  Из Google Calendar
                </p>
                <Link href="/events" className="flex items-center gap-1 text-[10px] text-[#999] hover:text-[#111] transition-colors uppercase tracking-wider">
                  Все <ArrowRight className="h-2.5 w-2.5" />
                </Link>
              </div>
              <div className="p-3">
                {loadingGoogle ? (
                  <div className="flex justify-center py-6">
                    <div className="w-5 h-5 rounded-full border-2 border-[#111] border-t-transparent animate-spin" />
                  </div>
                ) : googleError ? (
                  <p className="text-[11px] text-red-500 text-center py-4">{googleError}</p>
                ) : (
                  <GoogleCalendarView events={googleEvents} />
                )}
              </div>
            </div>
          )}
          <div className="surface overflow-hidden">
            <div className="surface-head">
              <p className="font-heading font-bold text-[13px] text-[#111]">Последние диалоги</p>
              <Link href="/dialogs" className="flex items-center gap-1 text-[10px] text-[#999] hover:text-[#111] transition-colors uppercase tracking-wider">
                Все <ArrowRight className="h-2.5 w-2.5" />
              </Link>
            </div>
            <div className="divide-y divide-[#f5f5f5]">
              {data.recentDialogs.length === 0
                ? <p className="text-[11px] text-[#ccc] text-center py-6">Нет диалогов</p>
                : data.recentDialogs.map(d => {
                    const lastMsg = d.messages[0];
                    const isAlert = d.status === "needs_manager";
                    const st = DIALOG_STATUS[d.status] ?? { label: d.status, variant: "secondary" as const };
                    return (
                      <Link key={d.id} href="/dialogs"
                        className="flex items-center gap-3 px-4 py-3 hover:bg-[#fafafa] transition-colors">
                        <div className={`w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 ${
                          isAlert ? "bg-[#FFE600] text-[#111]" : "bg-[#f0f0f0] text-[#555]"
                        }`}>
                          {d.user.firstName[0]}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-[12px] font-semibold text-[#111] truncate">
                            {d.user.firstName} {d.user.lastName}
                            {d.user.username && <span className="text-[#bbb] font-normal ml-1 text-[10px]">@{d.user.username}</span>}
                          </p>
                          {lastMsg && <p className="text-[10px] text-[#999] truncate mt-0.5">{lastMsg.text}</p>}
                        </div>
                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <Badge variant={st.variant}>{st.label}</Badge>
                          <span className="text-[9px] text-[#ccc]">{formatWhen(d.updatedAt)}</span>
                        </div>
                      </Link>
                    );
                  })}
            </div>
          </div>
        </div>

        {/* Рассылки и плеер */}
        <div className="grid lg:grid-cols-2 gap-3">
          <div className="surface overflow-hidden">
            <div className="surface-head">
              <p className="font-heading font-bold text-[13px] text-[#111]">Рассылки</p>
              <Link href="/broadcasts" className="flex items-center gap-1 text-[10px] text-[#999] hover:text-[#111] transition-colors uppercase tracking-wider">
                Все <ArrowRight className="h-2.5 w-2.5" />
              </Link>
            </div>
            <div className="divide-y divide-[#f5f5f5]">
              {data.broadcasts.length === 0
                ? <p className="text-[11px] text-[#ccc] text-center py-4">Нет рассылок</p>
                : data.broadcasts.map(b => {
                    const Icon = BROADCAST_ICON[b.scheduleType] || Send;
                    return (
                      <Link key={b.id} href="/broadcasts"
                        className="flex items-center gap-3 px-4 py-3 hover:bg-[#fafafa] transition-colors">
                        <div className="w-6 h-6 rounded-md bg-[#f0f0f0] flex items-center justify-center shrink-0">
                          <Icon className="h-3 w-3 text-[#777]" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-[12px] font-semibold text-[#111] truncate">{b.name}</p>
                          <p className="text-[9px] text-[#bbb]">
                            {b.recurringDesc || (b.nextRunAt ? formatDate(b.nextRunAt) : `${b.totalSent} отправлено`)}
                          </p>
                        </div>
                        <Badge variant={BROADCAST_VARIANT[b.status]}>{BROADCAST_STATUS[b.status]}</Badge>
                      </Link>
                    );
                  })}
            </div>
          </div>
          <div className="flex flex-col gap-3">
            <Link href="/broadcasts"
              className="flex items-center justify-between surface px-4 py-3 hover:-translate-y-px transition-all group">
              <div>
                <p className="font-heading font-bold text-[#111] text-[13px] tracking-[-0.01em]">Создать рассылку</p>
                <p className="text-[#999] text-[10px] mt-0.5">Сообщение резидентам</p>
              </div>
              <Bell className="h-4 w-4 text-[#c7c7cc] group-hover:text-[#111] transition-colors" />
            </Link>
            {/* ── MUSIC PLAYER ──────────────────────────────────────── */}
            {playerVisible && (
            <div className="bg-[#111] rounded-xl overflow-hidden">
              <div className="flex">
                {/* Album art */}
                <div className="w-[88px] h-[88px] shrink-0 bg-cover bg-center bg-[#222]"
                  style={currentTrack.cover ? { backgroundImage: `url('${currentTrack.cover}')` } : {}} />
                {/* Info + controls */}
                <div className="flex-1 p-3 flex flex-col justify-between min-w-0">
                  <div className="min-w-0">
                    <p className="text-[12px] font-semibold text-white truncate">{currentTrack.title}</p>
                    <p className="text-[10px] text-white/40 truncate">{currentTrack.artist}</p>
                  </div>
                  <div
                    className="h-0.5 bg-white/15 rounded-full overflow-hidden cursor-pointer my-1"
                    onClick={e => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      seekTo((e.clientX - rect.left) / rect.width);
                    }}
                  >
                    <div className="h-full bg-[#FFE600] rounded-full transition-all duration-300" style={{ width: `${progress}%` }} />
                  </div>
                  <div className="flex items-center gap-2">
                    <button onClick={prevTrack} className="text-white/40 hover:text-white transition-colors">
                      <SkipBack className="h-3.5 w-3.5" />
                    </button>
                    <button onClick={togglePlay}
                      className="w-7 h-7 rounded-full bg-[#FFE600] flex items-center justify-center hover:bg-[#f5db00] transition-colors">
                      {isPlaying
                        ? <Pause className="h-3 w-3 text-[#111]" />
                        : <Play className="h-3 w-3 text-[#111] ml-0.5" />}
                    </button>
                    <button onClick={nextTrack} className="text-white/40 hover:text-white transition-colors">
                      <SkipForward className="h-3.5 w-3.5" />
                    </button>
                    <button onClick={() => setPlayerVisible(false)} className="text-white/20 hover:text-white/60 transition-colors ml-auto" title="Скрыть плеер">
                      <Volume2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
            )}
          </div>
        </div>

        {/* Жив ли бот — в самом низу: пока всё хорошо, это не новость.
            Когда лежит, карточка краснеет и её видно и отсюда */}
        <UptimeCard status={uptime} />
      </div>
    </div>
  );
}


/** UptimeRobot отдаёт дату сбоя строкой в своём формате; если не разобрали — молчим, а не «Invalid Date» */
function fmtDowntime(raw: string | null | undefined): string {
  if (!raw) return "";
  const d = new Date(raw);
  return isNaN(d.getTime()) ? "" : ` · последний сбой ${formatDate(d)}`;
}

function PipelineCard({ p }: { p?: PipelineStats }) {
  if (!p) return null;
  const steps = [
    { label: "В работе", value: p.inWork, hint: "новые и в переписке" },
    { label: "Одобрены", value: p.approved, hint: "встреча, верификация, договор" },
    { label: "Ждём оплату", value: p.awaitingPayment, hint: "счёт выставлен" },
    { label: "Внедрение", value: p.onboarding, hint: "новички в клубе" },
  ];
  return (
    <div className="surface overflow-hidden">
      <div className="surface-head">
        <p className="font-heading font-bold text-[13px] text-[#111]">Воронка</p>
        <Link href="/pipeline" className="flex items-center gap-1 text-[10px] text-[#999] hover:text-[#111] transition-colors uppercase tracking-wider">
          Доска <ArrowRight className="h-2.5 w-2.5" />
        </Link>
      </div>
      <div className="p-4">
        <div className="grid grid-cols-4 gap-2">
          {steps.map((st, i) => (
            <div key={st.label} className="relative pr-3">
              <p className="font-heading font-bold text-[22px] text-[#111] tracking-[-0.02em] leading-none">{st.value}</p>
              <p className="text-[10px] font-medium text-[#555] mt-1">{st.label}</p>
              <p className="text-[9px] text-[#bbb] leading-tight">{st.hint}</p>
              {i < steps.length - 1 && <ArrowRight className="absolute right-0 top-1.5 h-3 w-3 text-[#ddd]" />}
            </div>
          ))}
        </div>
        <p className="text-[11px] text-[#777] mt-3 pt-3 border-t border-black/[0.05]">
          За неделю: <span className="text-[#111] font-medium">+{p.newWeek}</span> новых заявок ·{" "}
          <span className="text-emerald-700 font-medium">{p.paidWeek}</span> оплатили ·{" "}
          <span className={p.rejectedWeek ? "text-red-600 font-medium" : ""}>{p.rejectedWeek}</span> отказов
        </p>
      </div>
    </div>
  );
}

function TasksByStaff({ rows, scope }: { rows: StaffTasks[]; scope?: { all: boolean; linked: boolean } }) {
  const total = rows.reduce((n, r) => n + r.open, 0);
  const overdue = rows.reduce((n, r) => n + r.overdue, 0);
  return (
    <div className="surface overflow-hidden">
      <div className="surface-head">
        <p className="font-heading font-bold text-[13px] text-[#111]">
          {scope?.all ? "Задачи по сотрудникам" : "Мои задачи"}
          {total > 0 && <span className="text-[#999] font-normal ml-1.5">{total}{overdue > 0 && <span className="text-red-600"> · {overdue} просрочено</span>}</span>}
        </p>
        <Link href="/tasks" className="flex items-center gap-1 text-[10px] text-[#999] hover:text-[#111] transition-colors uppercase tracking-wider">
          Все <ArrowRight className="h-2.5 w-2.5" />
        </Link>
      </div>
      {scope && !scope.all && !scope.linked ? (
        <p className="text-[11px] text-[#999] px-4 py-5">Ваш аккаунт не привязан к сотруднику — попросите супер-админа в «Администраторах»</p>
      ) : total === 0 ? (
        <p className="text-[11px] text-[#ccc] text-center py-6">Открытых задач нет</p>
      ) : (
        <div className="divide-y divide-[#f5f5f5]">
          {rows.map(r => (
            <Link key={r.id ?? "none"} href="/tasks" className="flex items-center gap-3 px-4 py-2.5 hover:bg-[#fafafa] transition-colors">
              <div className={`w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 ${r.overdue ? "bg-red-50 text-red-600" : "bg-[#f0f0f0] text-[#555]"}`}>
                {r.id ? r.name.split(" ").map(w => w[0]).join("").slice(0, 2).toUpperCase() : "—"}
              </div>
              <p className="flex-1 text-[12px] font-medium text-[#111] truncate">{r.name}</p>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[11px] text-[#555] tabular-nums">{r.open}</span>
                {r.overdue > 0 && <span className="text-[10px] font-medium text-red-600 bg-red-50 rounded-full px-1.5 py-px">{r.overdue} просроч.</span>}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function MembershipDue({ items, total }: { items: NonNullable<DashboardData["membershipDue"]>; total: number }) {
  const now = useNow();
  return (
    <div className="surface overflow-hidden">
      <div className="surface-head">
        <p className="font-heading font-bold text-[13px] text-[#111]">
          Продления{total > 0 && <span className="text-[#999] font-normal ml-1.5">{total}</span>}
        </p>
        <Link href="/users" className="flex items-center gap-1 text-[10px] text-[#999] hover:text-[#111] transition-colors uppercase tracking-wider">
          Все <ArrowRight className="h-2.5 w-2.5" />
        </Link>
      </div>
      {items.length === 0 ? (
        <p className="text-[11px] text-[#ccc] text-center py-6">На ближайшие две недели продлений нет</p>
      ) : (
        <div className="divide-y divide-[#f5f5f5]">
          {items.map(u => {
            const until = u.paidUntil ? new Date(u.paidUntil).getTime() : null;
            const left = until != null ? Math.ceil((until - now) / 86_400_000) : null;
            const expired = left != null && left < 0;
            return (
              <CardLink key={u.id} kind="user" id={u.id} className="w-full text-left flex items-center gap-3 px-4 py-2.5 hover:bg-[#fafafa] transition-colors">
                <div className={`w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 ${expired ? "bg-red-50 text-red-600" : "bg-[#f0f0f0] text-[#555]"}`}>
                  {u.firstName[0]}{u.lastName?.[0] ?? ""}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[12px] font-medium text-[#111] truncate">{u.firstName} {u.lastName}</p>
                  <p className="text-[10px] text-[#999] truncate">{u.tariff?.title ?? "без тарифа"}{u.username && ` · @${u.username}`}</p>
                </div>
                <span className={`text-[10.5px] shrink-0 ${expired ? "text-red-600 font-medium" : left != null && left <= 3 ? "text-amber-700" : "text-[#999]"}`}>
                  {left == null ? "—" : expired ? `истекло ${-left} дн. назад` : left === 0 ? "сегодня" : `через ${left} дн.`}
                </span>
              </CardLink>
            );
          })}
        </div>
      )}
    </div>
  );
}


/**
 * Состояние бота по внешнему мониторингу.
 *
 * Показываем и когда данных нет: ссылка на страницу статуса нужна как раз в тот
 * момент, когда что-то не работает — включая наш собственный запрос к ней.
 */
function UptimeCard({ status }: { status: UptimeStatus | null }) {
  const state = status?.ok ? status.state : undefined;
  const down = state === "down";

  const label =
    state === "up" ? "Бот работает" :
    down ? "Бот недоступен" :
    status && !status.ok ? "Состояние неизвестно" :
    "Проверяем состояние…";

  const detail =
    status?.ok && status.ratio30
      ? `${status.name} · аптайм за 30 дней ${status.ratio30}%${fmtDowntime(status.lastDowntime)}`
      : status && !status.ok
        ? `Не удалось спросить UptimeRobot${status.reason ? `: ${status.reason}` : ""} — посмотрите на странице статуса`
        : "Мониторинг UptimeRobot";

  return (
    <div className={`flex items-center gap-3 rounded-2xl p-4 ${
      down ? "border border-red-200 bg-red-50" : "surface"
    }`}>
      <span className="relative flex h-2.5 w-2.5 shrink-0">
        {down && <span className="absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75 animate-ping" />}
        <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
          state === "up" ? "bg-emerald-500" : down ? "bg-red-500" : "bg-[#c7c7cc]"
        }`} />
      </span>

      <div className="min-w-0 flex-1">
        <p className={`text-[13px] font-medium ${down ? "text-red-700" : "text-[#111]"}`}>{label}</p>
        <p className={`text-[11px] truncate ${down ? "text-red-500" : "text-[#999]"}`}>{detail}</p>
      </div>

      <a
        href={status?.url ?? UPTIME_STATUS_URL}
        target="_blank"
        rel="noreferrer"
        className={`flex items-center gap-1.5 shrink-0 px-3 py-1.5 rounded-[10px] text-[12px] font-medium transition-colors ${
          down ? "bg-red-600 text-white hover:bg-red-700" : "bg-black/[0.05] text-[#3a3a3c] hover:bg-black/[0.09]"
        }`}
      >
        <Activity className="h-3.5 w-3.5" />
        Мониторинг
        <ExternalLink className="h-3 w-3 opacity-60" />
      </a>
    </div>
  );
}

/** Список «требует действия»: строка ведёт в карточку или раздел */
function InboxList({ items }: { items: InboxItem[] }) {
  const [showAll, setShowAll] = useState(false);
  if (items.length === 0) {
    return (
      <div className="surface px-4 py-3 flex items-center gap-2 text-[12.5px] text-[#8e8e93]">
        <Inbox className="h-3.5 w-3.5 text-emerald-600" />Ничего не ждёт решения — всё в работе.
      </div>
    );
  }
  const visible = showAll ? items : items.slice(0, 8);
  const dot = { critical: "bg-red-500", warn: "bg-amber-400", info: "bg-[#c7c7cc]" };
  const Row = ({ it }: { it: InboxItem }) => (
    <>
      <span className={`w-2 h-2 rounded-full shrink-0 ${dot[it.tone]}`} />
      <div className="flex-1 min-w-0">
        <p className="text-[12.5px] text-[#111] truncate">{it.title}</p>
        <p className="text-[10.5px] text-[#999] truncate">{it.sub}</p>
      </div>
      <ArrowRight className="h-3 w-3 text-[#c7c7cc] shrink-0" />
    </>
  );
  const cls = "flex items-center gap-3 px-4 py-2 hover:bg-[#fafafa] transition-colors";
  return (
    <div className="surface overflow-hidden">
      <div className="surface-head">
        <p className="font-heading font-bold text-[13px] text-[#111] flex items-center gap-1.5">
          <Inbox className="h-3.5 w-3.5 text-[#111]" />
          Требует действия
          <span className="text-[#999] font-normal">· {items.length}</span>
        </p>
        {items.length > 8 && (
          <button onClick={() => setShowAll(v => !v)} className="text-[10px] text-[#999] hover:text-[#111] uppercase tracking-wider">
            {showAll ? "Свернуть" : "Все"}
          </button>
        )}
      </div>
      <div className="divide-y divide-[#f5f5f5]">
        {visible.map(it => it.card
          ? <CardLink key={it.key} kind={it.card.kind} id={it.card.id} className={cls}><Row it={it} /></CardLink>
          : <Link key={it.key} href={it.href ?? "#"} className={cls}><Row it={it} /></Link>
        )}
      </div>
    </div>
  );
}
