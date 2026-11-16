"use client";

import { useEffect, useState, useRef, Fragment } from "react";
import { ResidentProfileModal } from "@/components/admin/resident-profile-modal";
import { BotVideoComposer } from "@/components/admin/video-notes";
import { Modal } from "@/components/ui/modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CheckCircle, Send, Bot, User, Shield, ArrowLeft, ChevronRight, BellOff, Sparkles, AlertTriangle, Video, X, FileText } from "lucide-react";
import { TemplatePicker, TemplateManager, useReplyTemplates } from "@/components/admin/reply-templates";
import { PageHelp } from "@/components/ui/page-help";
import { RichText, TgHtml } from "@/components/ui/rich-text";
import { htmlToPlain, isEmptyHtml } from "@/lib/tg-html";
import { PageIcon } from "@/components/admin/page-icon";

interface Message {
  id: string; text: string; fromBot: boolean; fromAdmin: boolean; createdAt: string;
  videoNoteId?: string | null; botId?: string;
  fileId?: string | null; fileType?: string | null;
}
interface Dialog {
  id: string; userId: string; status: string; updatedAt: string;
  user: { firstName: string; lastName: string | null; username: string | null; telegramId: string | null };
  /** У резидента есть приложение клуба — ответ увидит и там */
  inApp?: boolean;
  messages: Message[];            // в списке — только последнее сообщение
  _count?: { messages: number };
  truncated?: boolean;
}

/**
 * Дата в переписке и в списке диалогов.
 *
 * Раньше и там и там выводилось одно только время, поэтому сообщение трёхнедельной
 * давности выглядело точно так же, как сегодняшнее, — по списку было не понять,
 * когда человек в последний раз писал.
 *
 * Всё считаем по московскому времени: клуб и менеджеры в Москве, а браузер может
 * стоять в другом поясе, и тогда «сегодня» разъезжается с тем, что видит менеджер.
 */
const MSK = "Europe/Moscow";

/** Календарный день по МСК в виде "2026-08-22" — по нему группируем и сравниваем */
function mskDay(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: MSK, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(d);
}

/** Насколько давно это было: 0 — сегодня, 1 — вчера, дальше просто число дней */
function daysAgo(day: string): number {
  const today = mskDay(new Date());
  const ms = Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`);
  return Math.round(ms / 86400000);
}

/** Заголовок разделителя в переписке: «Сегодня», «Вчера», «22 августа» */
function dayLabel(day: string): string {
  const ago = daysAgo(day);
  if (ago === 0) return "Сегодня";
  if (ago === 1) return "Вчера";
  const d = new Date(`${day}T12:00:00Z`);
  const sameYear = day.slice(0, 4) === mskDay(new Date()).slice(0, 4);
  return d.toLocaleDateString("ru-RU", {
    day: "numeric", month: "long", timeZone: MSK,
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/** Отметка в списке диалогов — короткая, она стоит в одну строку с именем */
function listStamp(iso: string): string {
  const d = new Date(iso);
  const ago = daysAgo(mskDay(d));
  if (ago === 0) return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: MSK });
  if (ago === 1) return "вчера";
  // На этой неделе полезнее день недели, чем число: «пн» читается быстрее, чем «18 авг»
  if (ago < 7) return d.toLocaleDateString("ru-RU", { weekday: "short", timeZone: MSK });
  const sameYear = mskDay(d).slice(0, 4) === mskDay(new Date()).slice(0, 4);
  return sameYear
    ? d.toLocaleDateString("ru-RU", { day: "numeric", month: "short", timeZone: MSK }).replace(".", "")
    : d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit", timeZone: MSK });
}

function statusColor(status: string) {
  if (status === "needs_manager") return "bg-[#FF3B30]";
  if (status === "manager") return "bg-[#007AFF]";
  if (status === "closed") return "bg-[#8E8E93]";
  return "bg-[#34C759]";
}

function statusLabel(status: string) {
  if (status === "needs_manager") return "Ждёт ответа";
  if (status === "manager") return "Менеджер";
  if (status === "closed") return "Закрыт";
  return "AI бот";
}

function Avatar({ name, size = 40, selected = false }: { name: string; size?: number; selected?: boolean }) {
  return (
    <div
      className={`rounded-full flex items-center justify-center font-semibold shrink-0 ${selected ? "bg-white/25 text-white" : "bg-[#E9E9EB] text-[#3C3C43]"}`}
      style={{ width: size, height: size, fontSize: size * 0.38 }}
    >
      {name[0]?.toUpperCase()}
    </div>
  );
}

export default function DialogsPage() {
  const [dialogs, setDialogs] = useState<Dialog[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Dialog | null>(null);
  const [profileUserId, setProfileUserId] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [replyBotId, setReplyBotId] = useState("");
  const [videoNoteId, setVideoNoteId] = useState("");
  const [videoMenuOpen, setVideoMenuOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [filter, setFilter] = useState<"all" | "needs_manager" | "manager" | "bot" | "closed">("all");
  const [mobileView, setMobileView] = useState<"list" | "chat">("list");
  const [error, setError] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [managerOpen, setManagerOpen] = useState(false);
  const replyTemplates = useReplyTemplates();
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const scrollBoxRef = useRef<HTMLDivElement>(null);

  // id открытого диалога держим в ref, чтобы таймер опроса видел актуальное значение
  const selectedIdRef = useRef<string | null>(null);
  useEffect(() => { selectedIdRef.current = selected?.id ?? null; }, [selected]);
  const sendingRef = useRef(false);
  // По какому диалогу и скольким сообщениям уже прокручивали — чтобы не дёргать
  // прокрутку на каждом опросе, пока менеджер читает историю
  const scrollMarkRef = useRef<{ id: string; count: number }>({ id: "", count: 0 });

  const reasonOf = async (res: Response): Promise<string> => {
    try {
      const data = await res.json();
      if (data?.error) return data.error;
    } catch { /* тело не JSON */ }
    return `HTTP ${res.status}`;
  };

  /** Список слева — только последние сообщения, дёшево опрашивать */
  const loadList = async () => {
    try {
      const r = await fetch("/api/dialogs", { cache: "no-store" });
      if (!r.ok) return;
      const data: Dialog[] = await r.json();
      if (!Array.isArray(data)) return;
      setDialogs(data);
      setLoading(false);
    } catch {
      // сетевой сбой — пропускаем тик
    }
  };

  /** Переписка открытого диалога — грузится отдельно */
  const loadThread = async (id: string) => {
    try {
      const r = await fetch(`/api/dialogs/${id}`, { cache: "no-store" });
      if (!r.ok) return;
      const data: Dialog = await r.json();
      setSelected(prev => {
        // Не подменяем объект, если ничего не изменилось — иначе лишние перерисовки
        if (prev && prev.id === data.id
          && prev.messages.length === data.messages.length
          && prev.status === data.status
          && prev.updatedAt === data.updatedAt) return prev;
        return data;
      });
    } catch {
      // сетевой сбой — пропускаем тик
    }
  };

  const tick = async () => {
    await loadList();
    if (selectedIdRef.current) await loadThread(selectedIdRef.current);
  };

  useEffect(() => {
    tick();
    const t = setInterval(tick, 3_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!selected) return;
    const mark = scrollMarkRef.current;
    const switchedDialog = mark.id !== selected.id;
    // Сначала показывается превью из списка (одно сообщение), затем подгружается
    // вся переписка — этот момент тоже считаем открытием диалога, иначе длинный
    // чат остаётся прокрученным в самое начало
    const threadJustLoaded = mark.count <= 1 && selected.messages.length > 1;
    const grew = selected.messages.length > mark.count;
    if (!switchedDialog && !threadJustLoaded && !grew) return;

    // При новом сообщении не выдёргиваем менеджера, если он ушёл читать вверх
    const box = scrollBoxRef.current;
    const nearBottom = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 200;
    const jump = switchedDialog || threadJustLoaded;
    if (jump || nearBottom) {
      messagesEndRef.current?.scrollIntoView({ behavior: jump ? "auto" : "smooth" });
    }
    scrollMarkRef.current = { id: selected.id, count: selected.messages.length };
  }, [selected]);

  // «/» в пустом поле — открыть шаблоны, как в мессенджерах команды
  useEffect(() => {
    if (reply.trim() !== "/") return;
    const t = setTimeout(() => { setReply(""); setPickerOpen(true); }, 0);
    return () => clearTimeout(t);
  }, [reply]);

  const handleSelect = (d: Dialog) => {
    setVideoMenuOpen(false);
    setPickerOpen(false);
    setSelected(d);
    setVideoNoteId(""); setReply("");
    setMobileView("chat");
    setError("");
    loadThread(d.id);
  };

  const handleBack = () => {
    setMobileView("list");
    setVideoMenuOpen(false);
    setSelected(null);
  };

  // ?open=<id> — пришли из «Сегодня» или поиска написать конкретному человеку
  const openedFromLink = useRef(false);
  useEffect(() => {
    if (openedFromLink.current || loading) return;
    const id = new URLSearchParams(window.location.search).get("open");
    if (!id) { openedFromLink.current = true; return; }
    const d = dialogs.find(x => x.id === id);
    if (!d) return;
    openedFromLink.current = true;
    const t = setTimeout(() => {
      handleSelect(d);
      window.history.replaceState(null, "", window.location.pathname);
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogs, loading]);

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    // Без этой проверки быстрый двойной Enter отправлял два сообщения
    if ((isEmptyHtml(reply) && !videoNoteId) || !selected || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setError("");

    try {
    const res = await fetch("/api/dialogs/reply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dialogId: selected.id, text: reply, botId: replyBotId, videoNoteId }),
    });

    if (res.ok) {
      setReply(""); setVideoNoteId("");
      await tick();
    } else {
      // Текст оставляем в поле — сообщение не доставлено, его нужно отправить заново
      const data = await res.json();
      if (data.videoSent) { setVideoNoteId(""); await tick(); }
      setError(data.error || "Не удалось отправить сообщение");
    }
    } catch { setError("Нет подтверждения доставки. Проверьте чат Telegram перед повтором."); }
    sendingRef.current = false;
    setSending(false);
  };

  const updateStatus = async (id: string, status: string) => {
    const res = await fetch("/api/dialogs", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, status }),
    });
    if (!res.ok) { setError(await reasonOf(res)); return; }
    setError("");
    await tick();
  };

  const filtered = dialogs.filter(d => filter === "all" || d.status === filter);
  const needsCount = dialogs.filter(d => d.status === "needs_manager").length;

  const FILTERS = [
    { v: "all", l: "Все" },
    { v: "needs_manager", l: "Ответить" },
    { v: "manager", l: "Менеджер" },
    { v: "bot", l: "Бот" },
    { v: "closed", l: "Закрытые" },
  ] as const;

  return (
    <div className="flex flex-col h-[calc(100vh-80px)]">

      {/* ── HEADER ── */}
      <div className="flex items-center justify-between mb-3 shrink-0">
        <div>
          <div className="flex items-center gap-2.5">
            <PageIcon />
            <h1 className="page-title">Диалоги</h1>
            <PageHelp
              title="Диалоги"
              description="Переписка резидентов с ботом. Здесь видны все чаты — автоматические и те, где требуется ответ менеджера."
              sections={[
                { icon: "🔴", title: "Требуют ответа", body: "Диалог краснеет, когда ИИ решил, что нужен живой человек, резидент прямо попросил менеджера, нажал кнопку в меню или прислал чек. Пока диалог красный или в режиме «Менеджер», ИИ молчит, а резиденту приходит уведомление, что его сообщение передано." },
                { icon: "🤖", title: "Режимы диалога", body: "Бот — автоответ ИИ активен. Менеджер — вы отвечаете вручную. Можно переключить в каждом диалоге." },
                { icon: "✉️", title: "Отправить сообщение", body: "Напишите в поле внизу и нажмите Enter. Сообщение придёт резиденту в Telegram." },
                { icon: "🔄", title: "Фильтры", body: "Переключайте вкладки чтобы быстро находить нужные диалоги." },
              ]}
            />
          </div>
          <p className="text-[12px] text-[#6e6e73] mt-0.5">
            {needsCount > 0 && <span className="text-[#FF3B30] font-medium">{needsCount} ждут ответа · </span>}
            {dialogs.length} всего
          </p>
        </div>
      </div>

      {/* ── FILTER PILLS ── */}
      <div className="flex gap-1.5 mb-3 shrink-0 flex-wrap">
        {FILTERS.map(({ v, l }) => (
          <button
            key={v}
            onClick={() => setFilter(v as typeof filter)}
            className={`px-3 py-1 rounded-full text-[12px] font-medium transition-all ${
              filter === v
                ? "bg-[#111] text-white"
                : "bg-[#F2F2F7] text-[#3C3C43] hover:bg-[#E5E5EA]"
            }`}
          >
            {l}
            {v === "needs_manager" && needsCount > 0 && (
              <span className={`ml-1 ${filter === v ? "text-red-300" : "text-[#FF3B30]"}`}>{needsCount}</span>
            )}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex justify-center py-12">
          <div className="w-6 h-6 rounded-full border-2 border-[#111] border-t-transparent animate-spin" />
        </div>
      ) : (
        <div className="flex flex-1 min-h-0 gap-3">

          {/* ── LIST PANEL ── hidden on mobile when chat is open */}
          <div className={`
            flex flex-col
            w-full sm:w-[300px] sm:shrink-0
            ${mobileView === "chat" ? "hidden sm:flex" : "flex"}
            surface overflow-hidden
            shadow-[0_1px_3px_rgba(0,0,0,0.06),0_4px_16px_rgba(0,0,0,0.04)]
          `}>
            <div className="flex-1 overflow-y-auto divide-y divide-[#F2F2F7]">
              {filtered.length === 0 && (
                <p className="text-[12px] text-[#a1a1a6] text-center py-12">Нет диалогов</p>
              )}
              {filtered.map(d => {
                const isSelected = selected?.id === d.id;
                const lastMsg = d.messages[d.messages.length - 1];
                const time = listStamp(d.updatedAt);

                return (
                  <button
                    key={d.id}
                    onClick={() => handleSelect(d)}
                    className={`w-full text-left flex items-center gap-3 px-4 py-3.5 transition-colors ${
                      isSelected ? "bg-[#F2F2F7]" : "hover:bg-[#F9F9F9]"
                    }`}
                  >
                    <div className="relative shrink-0">
                      <Avatar name={d.user.firstName} size={44} />
                      <span className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white ${statusColor(d.status)}`} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between mb-0.5">
                        <span className="font-semibold text-[14px] text-[#111] truncate">
                          {d.user.firstName} {d.user.lastName}
                        </span>
                        <span className="text-[11px] text-[#6e6e73] shrink-0 ml-2">{time}</span>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[12px] text-[#6e6e73] truncate flex-1">
                          {lastMsg ? htmlToPlain(lastMsg.text) : "Нет сообщений"}
                        </span>
                        {d.status === "needs_manager" && (
                          <span className="w-2 h-2 rounded-full bg-[#FF3B30] shrink-0" />
                        )}
                      </div>
                    </div>
                    <ChevronRight className="h-3.5 w-3.5 text-[#a1a1a6] shrink-0 sm:hidden" />
                  </button>
                );
              })}
            </div>
          </div>

          {/* ── CHAT PANEL ── */}
          <div className={`
            flex-1 min-w-0 flex-col min-h-0
            ${mobileView === "list" ? "hidden sm:flex" : "flex"}
            ${!selected ? "sm:flex" : ""}
          `}>
            {selected ? (
              <div className="flex flex-col h-full surface overflow-hidden">

                {/* Chat header — Apple Messages style */}
                <div className="flex items-center gap-3 px-4 py-3 border-b border-[#F2F2F7] shrink-0 bg-white/80">
                  {/* Back button — mobile only */}
                  <button
                    onClick={handleBack}
                    className="sm:hidden flex items-center gap-1 text-[#007AFF] text-[15px] font-medium -ml-1"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    <span>Диалоги</span>
                  </button>

                  {/* Avatar + name centered on mobile, left on desktop */}
                  <button type="button" onClick={() => setProfileUserId(selected.userId)}
                    aria-label={`Открыть профиль резидента ${selected.user.firstName} ${selected.user.lastName ?? ""}`}
                    className="flex items-center gap-3 flex-1 min-w-0 justify-center sm:justify-start rounded-lg hover:bg-black/[0.03] focus-visible:outline-2 focus-visible:outline-[#007AFF] py-1 text-left">
                    <div className="relative">
                      <Avatar name={selected.user.firstName} size={36} />
                      <span className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white ${statusColor(selected.status)}`} />
                    </div>
                    <div className="text-center sm:text-left">
                      <p className="font-semibold text-[15px] text-[#111] leading-tight">
                        {selected.user.firstName} {selected.user.lastName}
                      </p>
                      <p className="text-[11px] text-[#6e6e73]">
                        {selected.user.username ? `@${selected.user.username}` : selected.user.telegramId ? `ID ${selected.user.telegramId}` : "Без Telegram"}
                        {selected.inApp && " · 📱 в приложении"}
                      </p>
                      <span className="inline-flex items-center text-[10px] text-[#007AFF]">Профиль резидента<ChevronRight className="h-3 w-3" /></span>
                    </div>
                  </button>

                  {/* Actions */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    {/* AI тоггл — работает во всех статусах кроме closed */}
                    {selected.status !== "closed" && (
                      <button
                        onClick={() => updateStatus(selected.id, selected.status === "bot" ? "manager" : "bot")}
                        title={selected.status === "bot" ? "AI включён — нажмите чтобы отключить" : "AI выключен — нажмите чтобы включить"}
                        className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[11px] font-medium transition-colors ${
                          selected.status === "bot"
                            ? "bg-[#111] text-white hover:bg-[#333]"
                            : "bg-[#F2F2F7] text-[#6e6e73] hover:bg-[#E5E5EA]"
                        }`}
                      >
                        <Sparkles className="h-3 w-3" />
                        AI {selected.status === "bot" ? "вкл" : "выкл"}
                      </button>
                    )}

                    {/* Снять needs_manager флаг */}
                    {selected.status === "needs_manager" && (
                      <button
                        onClick={() => updateStatus(selected.id, "bot")}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#FFF0F0] text-[11px] font-medium text-[#FF3B30] hover:bg-[#FFE0E0] transition-colors"
                        title="Снять уведомление — вернуть AI"
                      >
                        <BellOff className="h-3 w-3" />Снять
                      </button>
                    )}

                    {/* Закрыть / Открыть */}
                    {selected.status !== "closed" ? (
                      <button
                        onClick={() => updateStatus(selected.id, "closed")}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#F2F2F7] text-[11px] font-medium text-[#3f3f44] hover:bg-[#E5E5EA] transition-colors"
                      >
                        <CheckCircle className="h-3 w-3" />Закрыть
                      </button>
                    ) : (
                      <button
                        onClick={() => updateStatus(selected.id, "bot")}
                        className="px-2.5 py-1.5 rounded-full bg-[#F2F2F7] text-[11px] font-medium text-[#3f3f44] hover:bg-[#E5E5EA] transition-colors"
                      >
                        Открыть
                      </button>
                    )}
                  </div>
                </div>

                {/* Messages */}
                <div ref={scrollBoxRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-1" style={{ background: "#F9F9FB" }}>
                  {selected.messages.length === 0 && (
                    <p className="text-[12px] text-[#a1a1a6] text-center py-12">Нет сообщений</p>
                  )}
                  {selected.truncated && (
                    <p className="text-[11px] text-[#6e6e73] text-center pb-2">
                      Показаны последние {selected.messages.length} из {selected._count?.messages} сообщений
                    </p>
                  )}
                  {selected.messages.map((msg, idx) => {
                    const isUser = !msg.fromBot && !msg.fromAdmin;
                    const isBot = msg.fromBot;
                    const isAdmin = msg.fromAdmin;
                    const time = new Date(msg.createdAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: MSK });
                    const prevMsg = selected.messages[idx - 1];
                    // Сутки сменились — ставим разделитель и заодно рвём группировку:
                    // склеенные пузыри через границу дня выглядели бы одной беседой
                    const day = mskDay(new Date(msg.createdAt));
                    const newDay = !prevMsg || day !== mskDay(new Date(prevMsg.createdAt));
                    const sameGroup = !newDay && prevMsg && (
                      (isUser && !prevMsg.fromBot && !prevMsg.fromAdmin) ||
                      (isBot && prevMsg.fromBot) ||
                      (isAdmin && prevMsg.fromAdmin)
                    );

                    return (
                      <Fragment key={msg.id}>
                      {newDay && (
                        <div className="flex items-center gap-3 pt-5 pb-1 first:pt-1" aria-hidden={false}>
                          <span className="h-px flex-1 bg-[#E5E5EA]" />
                          <span className="text-[11px] font-semibold tracking-wide text-[#6e6e73] uppercase">
                            {dayLabel(day)}
                          </span>
                          <span className="h-px flex-1 bg-[#E5E5EA]" />
                        </div>
                      )}
                      <div className={`flex items-end gap-2 ${isUser ? "justify-end" : "justify-start"} ${sameGroup ? "mt-0.5" : "mt-3"}`}>
                        {/* Avatar for bot/admin — only show on last in group */}
                        {!isUser && (
                          <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${isBot ? "bg-[#E9E9EB]" : "bg-[#007AFF]"} ${sameGroup ? "opacity-0" : ""}`}>
                            {isBot
                              ? <Bot className="h-3.5 w-3.5 text-[#6e6e73]" />
                              : <Shield className="h-3 w-3 text-white" />}
                          </div>
                        )}

                        <div className={`flex flex-col ${isUser ? "items-end" : "items-start"} max-w-[75%]`}>
                          {/* Sender label — only first in group */}
                          {!sameGroup && !isUser && (
                            <span className="text-[10px] text-[#6e6e73] mb-1 ml-1">
                              {isBot ? "AI Бот" : "Менеджер"}
                            </span>
                          )}

                          {/* Bubble */}
                          <div className={`px-4 py-2.5 ${
                            isUser
                              ? "bg-[#111] text-white rounded-[20px] rounded-br-[6px]"
                              : isBot
                              ? "bg-white text-[#111] rounded-[20px] rounded-bl-[6px] shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
                              : "bg-[#007AFF] text-white rounded-[20px] rounded-bl-[6px]"
                          }`}>
                            {msg.videoNoteId && <video src={`/api/video-notes/${msg.videoNoteId}`} controls playsInline preload="metadata" aria-label="Видеокружок" className="w-44 h-44 rounded-full object-cover bg-black mb-2" />}
                            {msg.fileId && msg.fileType === "photo" ? (
                              <a
                                href={`/api/tg-file?fileId=${msg.fileId}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="block"
                              >
                                <img
                                  src={`/api/tg-file?fileId=${msg.fileId}`}
                                  alt="фото"
                                  className="rounded-lg max-w-[240px] max-h-[240px] object-cover"
                                />
                              </a>
                            ) : msg.fileId ? (
                              <a
                                href={`/api/tg-file?fileId=${msg.fileId}&download=1`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center gap-2 text-[13px] underline underline-offset-2"
                              >
                                📎 {msg.text}
                              </a>
                            ) : (
                              <TgHtml html={msg.text} className="text-[14px] leading-snug block" />
                            )}
                          </div>

                          {/* Time */}
                          <span className="text-[10px] text-[#6e6e73] mt-0.5 mx-1">{time}</span>
                        </div>

                        {isUser && (
                          <div className={`w-7 h-7 rounded-full bg-[#111] flex items-center justify-center shrink-0 ${sameGroup ? "opacity-0" : ""}`}>
                            <User className="h-3 w-3 text-white" />
                          </div>
                        )}
                      </div>
                      </Fragment>
                    );
                  })}
                  <div ref={messagesEndRef} />
                </div>

                {error && (
                  <div className="flex items-start gap-2 px-4 py-2.5 bg-[#FFF0F0] border-t border-[#FFD9D9] text-[12px] text-[#FF3B30] shrink-0">
                    <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />{error}
                  </div>
                )}

                {/* Input — iMessage style */}
                {selected.status !== "closed" && (
                  <form onSubmit={handleReply} className="relative flex items-end gap-2 px-3 py-3 border-t border-[#F2F2F7] bg-white/90 shrink-0">
                    {pickerOpen && (
                      <TemplatePicker
                        templates={replyTemplates.templates}
                        context={replyTemplates.context}
                        person={{ firstName: selected.user.firstName, lastName: selected.user.lastName }}
                        onClose={() => setPickerOpen(false)}
                        onManage={() => { setPickerOpen(false); setManagerOpen(true); }}
                        onPick={html => { setReply(r => (isEmptyHtml(r) ? html : `${r}\n${html}`)); setPickerOpen(false); }}
                      />
                    )}
                    <div className="flex-1 min-w-0">
                      {videoNoteId && <div className="mb-2 flex items-center gap-2 rounded-xl bg-[#F2F2F7] p-2">
                        <video key={videoNoteId} src={`/api/video-notes/${videoNoteId}`} controls playsInline preload="metadata" aria-label="Прикреплённый кружок" className="h-16 w-16 rounded-full object-cover bg-black shrink-0" />
                        <button type="button" disabled={sending} onClick={() => setVideoMenuOpen(true)} className="text-xs text-[#007AFF]">Кружок прикреплён · изменить</button>
                        <button type="button" disabled={sending} onClick={() => setVideoNoteId("")} aria-label="Убрать кружок" className="ml-auto rounded-full p-1.5 hover:bg-black/5"><X className="h-4 w-4 text-[#6e6e73]" /></button>
                      </div>}
                      <RichText value={reply} onChange={setReply} placeholder="Сообщение" compact />
                    </div>
                    <button type="button" disabled={sending} onClick={() => setPickerOpen(o => !o)} aria-label="Шаблоны ответов" aria-expanded={pickerOpen}
                      title="Шаблоны ответов — или наберите «/»" className={`h-9 w-9 rounded-full flex items-center justify-center shrink-0 disabled:opacity-30 ${pickerOpen ? "bg-[#111] text-white" : "bg-[#F2F2F7] text-[#545458] hover:bg-[#E9E9EB]"}`}>
                      <FileText className="h-4 w-4" />
                    </button>
                    <button type="button" disabled={sending} onClick={() => setVideoMenuOpen(true)} aria-label="Выбрать видеокружок" aria-haspopup="dialog" aria-expanded={videoMenuOpen}
                      title="Прикрепить кружок" className={`h-9 w-9 rounded-full flex items-center justify-center shrink-0 disabled:opacity-30 ${videoNoteId ? "bg-[#E5F0FF] text-[#007AFF]" : "bg-[#F2F2F7] text-[#545458] hover:bg-[#E9E9EB]"}`}>
                      <Video className="h-4 w-4" />
                    </button>
                    <button
                      type="submit"
                      disabled={(isEmptyHtml(reply) && !videoNoteId) || sending}
                      className="w-9 h-9 rounded-full bg-[#111] flex items-center justify-center shrink-0 disabled:opacity-30 transition-opacity hover:bg-[#333]"
                    >
                      {sending
                        ? <div className="w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin" />
                        : <Send className="h-4 w-4 text-white" />}
                    </button>
                  </form>
                )}
              </div>
            ) : (
              <div className="flex-1 hidden sm:flex items-center justify-center text-[#a1a1a6]">
                <div className="text-center">
                  <div className="w-16 h-16 rounded-full bg-[#F2F2F7] flex items-center justify-center mx-auto mb-3">
                    <Bot className="h-8 w-8 text-[#6e6e73]" />
                  </div>
                  <p className="text-[14px] font-medium text-[#6e6e73]">Выберите диалог</p>
                </div>
              </div>
            )}
          </div>

        </div>
      )}
      <TemplateManager open={managerOpen} onClose={() => setManagerOpen(false)}
        templates={replyTemplates.templates} setTemplates={replyTemplates.setTemplates} onChanged={replyTemplates.reload} />
      {videoMenuOpen && selected && <Modal open onClose={() => setVideoMenuOpen(false)} title="Прикрепить кружок">
        <BotVideoComposer botId={replyBotId} videoNoteId={videoNoteId} disabled={sending} onChange={(botId, id) => { setReplyBotId(botId); setVideoNoteId(id); }} />
        <div className="mt-5 flex justify-end"><Button type="button" onClick={() => setVideoMenuOpen(false)}>Готово</Button></div>
      </Modal>}
      {profileUserId && <ResidentProfileModal key={profileUserId} userId={profileUserId} onClose={() => setProfileUserId(null)} />}
    </div>
  );
}
