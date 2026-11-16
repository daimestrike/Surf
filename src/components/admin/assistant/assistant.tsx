"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { X, ArrowUp, Square, RotateCcw, Check, TriangleAlert, ExternalLink, ChevronRight, LoaderCircle, Megaphone } from "lucide-react";
import { useCards } from "@/components/admin/pipeline/card-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { PAGES, pageOfPath } from "@/lib/assistant/pages";
import type { AssistantReply, ExecResult, Field, Nav, Proposal, Step } from "@/lib/assistant/types";
import type { Classification } from "@/lib/assistant/classifier";

/**
 * ИИ-ассистент панели: окно справа внизу, открывается кнопкой или ⌘J / Ctrl+J.
 *
 * Сервер (lib/assistant) сначала классифицирует запрос, потом модель ищет
 * данные и готовит действия. Переходы ассистент делает сам — открывает раздел
 * или карточку. Изменения — только карточкой: сотрудник видит, что именно
 * будет сделано, может поправить поля и нажимает кнопку. Отменённое и
 * выполненное ассистент помнит в следующем ходе.
 *
 * Разговор хранится в браузере: переживает переходы и обновление страницы,
 * но у каждого сотрудника свой и на сервер не уходит иначе как историей хода.
 */

type PState = Proposal & {
  state: "ready" | "running" | "done" | "cancelled";
  result?: ExecResult;
  error?: string;
};

interface Msg {
  id: string;
  role: "user" | "assistant";
  content: string;
  memo?: string;
  pending?: boolean;
  status?: string;
  error?: string;
  classification?: Classification;
  steps?: Step[];
  proposals?: PState[];
  navigate?: Nav[];
  suggestions?: string[];
  fast?: boolean;
}

const STORE = "wbsurf_assistant_v1";
const uid = () => Math.random().toString(36).slice(2, 10);

function AssistantLogo() {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="https://s3.twcstorage.ru/5e559db6-b49dc67b-2ab0-4413-9567-c6e34e6a5bd4/favicon.png.webp"
      alt=""
      aria-hidden="true"
      width={32}
      height={32}
      className="h-8 w-8 shrink-0 rounded-[8px] object-cover"
    />
  );
}

const INTENT_LABEL: Record<string, string> = {
  navigate: "Открыть", lookup: "Узнать", create: "Создать", update: "Изменить",
  delete: "Удалить", help: "Как сделать", chat: "Разговор", offtopic: "Не по теме",
};
const sectionLabel = (key: string) => PAGES.find(p => p.key === key)?.label ?? key;

const START: Record<string, string[]> = {
  dashboard: ["Что горит сегодня?", "Мои задачи на неделю", "У кого истекает членство?"],
  tasks: ["Мои просроченные задачи", "Поставь задачу на завтра", "Что у меня на сегодня?"],
  pipeline: ["Кто ждёт оплату?", "Сколько заявок в работе?", "Передай новую заявку сотруднику"],
  events: ["Ближайшие мероприятия", "Создай бизнес-завтрак", "Кто записан на ближайшее?"],
  users: ["Найди резидента", "Заведи нового резидента", "У кого истекает членство?"],
  broadcasts: ["Запланируй рассылку на завтра", "Ближайшие мероприятия"],
  dialogs: ["Кто писал последним?", "Ответь последнему резиденту"],
};
const DEFAULT_START = ["Что горит сегодня?", "Мои задачи на неделю", "Ближайшие мероприятия"];

function load(): Msg[] {
  try {
    const raw = localStorage.getItem(STORE);
    const list = raw ? (JSON.parse(raw) as Msg[]) : [];
    // Оборванный на полуслове ответ не восстанавливаем
    return list.filter(m => !m.pending).map(m => ({ ...m, proposals: m.proposals?.map(p => (p.state === "running" ? { ...p, state: "ready" as const } : p)) }));
  } catch { return []; }
}
function save(list: Msg[]) {
  try { localStorage.setItem(STORE, JSON.stringify(list.slice(-40))); } catch { /* приватный режим */ }
}

export function Assistant() {
  const router = useRouter();
  const pathname = usePathname();
  const cards = useCards();
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const loaded = useRef(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => { setMsgs(load()); loaded.current = true; });
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => { if (loaded.current) save(msgs); }, [msgs]);

  // ⌘J / Ctrl+J — открыть и закрыть, Esc — закрыть
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") { e.preventDefault(); setOpen(o => !o); }
      else if (e.key === "Escape" && open) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => { if (open) requestAnimationFrame(() => input.current?.focus()); }, [open]);
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" }); }, [msgs, open]);

  // Открыта карточка справа — сдвигаемся левее, чтобы не закрывать её. Адрес
  // карточка меняет через replaceState, события на это нет — сверяемся сами
  useEffect(() => {
    if (!open) return;
    const check = () => setCardOpen(new URLSearchParams(window.location.search).has("card"));
    check();
    const t = setInterval(check, 400);
    return () => clearInterval(t);
  }, [open]);

  const patch = useCallback((id: string, fn: (m: Msg) => Msg) => setMsgs(list => list.map(m => (m.id === id ? fn(m) : m))), []);

  const go = useCallback((n: Nav) => {
    if ("href" in n) router.push(n.href);
    else cards.openCard(n.card.kind, n.card.id);
  }, [router, cards]);

  /** Переходы из ответа: сначала раздел, потом карточка поверх него */
  const runNavs = useCallback((list: Nav[]) => {
    const page = list.find(n => "href" in n);
    const card = list.find(n => "card" in n);
    if (page) go(page);
    if (card) setTimeout(() => go(card), page ? 450 : 0);
  }, [go]);

  const send = useCallback(async (raw: string) => {
    const message = raw.trim();
    if (!message || busy) return;
    setText("");
    const history = msgs.filter(m => !m.pending && !m.error).map(m => ({ role: m.role, content: m.content, memo: m.memo }));
    const reply: Msg = { id: uid(), role: "assistant", content: "", pending: true, status: "Разбираю запрос…" };
    setMsgs(list => [...list, { id: uid(), role: "user", content: message }, reply]);
    setBusy(true);
    const controller = new AbortController();
    abort.current = controller;
    try {
      const res = await fetch("/api/assistant", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ message, history, path: window.location.pathname + window.location.search }),
      });
      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Ошибка ${res.status}`);
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      let finished = false;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i: number;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line) continue;
          const ev = JSON.parse(line);
          if (ev.type === "status") patch(reply.id, m => ({ ...m, status: ev.text }));
          else if (ev.type === "classified") patch(reply.id, m => ({ ...m, classification: ev.classification }));
          else if (ev.type === "step") patch(reply.id, m => ({ ...m, steps: [...(m.steps ?? []), ev.step] }));
          else if (ev.type === "error") throw new Error(ev.error);
          else if (ev.type === "done") {
            const r = ev.result as AssistantReply;
            finished = true;
            patch(reply.id, m => ({
              ...m, pending: false, status: undefined, content: r.reply, memo: r.memo, classification: r.classification,
              steps: r.steps, navigate: r.navigate, suggestions: r.suggestions, fast: r.fast,
              proposals: r.proposals.map(p => ({ ...p, state: "ready" as const })),
            }));
            if (r.navigate.length) runNavs(r.navigate);
          }
        }
      }
      if (!finished) throw new Error("Ответ оборвался — попробуйте ещё раз");
    } catch (e) {
      const stopped = (e as Error).name === "AbortError";
      patch(reply.id, m => ({ ...m, pending: false, status: undefined, error: stopped ? "Остановлено" : (e as Error).message || "ИИ сейчас недоступен" }));
    } finally {
      setBusy(false);
      abort.current = null;
    }
  }, [busy, msgs, patch, runNavs]);

  const setProposal = useCallback((msgId: string, pid: string, fn: (p: PState) => PState) =>
    patch(msgId, m => ({ ...m, proposals: m.proposals?.map(p => (p.id === pid ? fn(p) : p)) })), [patch]);

  const execute = useCallback(async (msgId: string, p: PState) => {
    setProposal(msgId, p.id, x => ({ ...x, state: "running", error: undefined }));
    try {
      const r = await fetch("/api/assistant/execute", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tool: p.tool, values: p.values }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || data.ok === false) throw new Error(data.message || data.error || `Ошибка ${r.status}`);
      const result = data as ExecResult;
      setProposal(msgId, p.id, x => ({ ...x, state: "done", result }));
      // Ассистент узнает о результате следующим ходом — через память сообщения
      patch(msgId, m => ({ ...m, memo: [m.memo, `выполнено: ${result.message}${result.memo ? ` (${result.memo})` : ""}`].filter(Boolean).join("; ") }));
      // Разделы, подписанные на карточки, перечитают данные
      cards.reload().catch(() => {});
      router.refresh();
    } catch (e) {
      setProposal(msgId, p.id, x => ({ ...x, state: "ready", error: (e as Error).message }));
    }
  }, [setProposal, patch, cards, router]);

  const cancel = useCallback((msgId: string, p: PState) => {
    setProposal(msgId, p.id, x => ({ ...x, state: "cancelled" }));
    patch(msgId, m => ({ ...m, memo: [m.memo, `сотрудник отменил: ${p.title}`].filter(Boolean).join("; ") }));
  }, [setProposal, patch]);

  const reset = () => { abort.current?.abort(); setMsgs([]); setText(""); input.current?.focus(); };

  const here = pageOfPath(pathname);
  const starters = (here && START[here.key]) || DEFAULT_START;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Квантум ИИ (⌘J)"
        aria-label="Открыть Квантум ИИ"
        // На телефоне кнопка живёт в верхней панели: внизу она закрывала поле ввода и
        // «Отправить». z ниже модалок и карточек, чтобы не лезть поверх их шапок
        className="fixed top-2 right-14 z-[45] h-8 w-8 rounded-lg lg:top-auto lg:bottom-5 lg:right-5 lg:z-[60] lg:h-12 lg:w-12 lg:rounded-full bg-[#111] text-white shadow-[0_8px_24px_rgba(0,0,0,0.22)] flex items-center justify-center hover:bg-[#222] active:scale-95 transition-all"
      >
        <AssistantLogo />
      </button>
    );
  }

  return (
    <section
      aria-label="Квантум ИИ"
      className={cn(
        "assistant-panel fixed z-[60] flex flex-col bg-white/95 backdrop-blur-xl border border-black/[0.06]",
        "inset-0 sm:inset-auto sm:bottom-5 sm:w-[420px] sm:h-[min(680px,calc(100vh-40px))] sm:rounded-2xl shadow-[0_16px_48px_rgba(0,0,0,0.18)]",
        cardOpen ? "sm:right-5 lg:right-[480px]" : "sm:right-5"
      )}
    >
      <header className="flex items-center gap-2.5 px-4 h-14 border-b border-black/[0.06] shrink-0">
        <AssistantLogo />
        <div className="flex-1 min-w-0">
          <div className="text-[14px] font-semibold text-[var(--ink)] leading-tight">Квантум ИИ</div>
          <div className="text-[11px] text-[var(--subtle)] leading-tight">Изменения по вашей кнопке</div>
        </div>
        {msgs.length > 0 && (
          <button type="button" onClick={reset} title="Новый разговор" className="h-8 w-8 rounded-lg text-[var(--muted)] hover:bg-black/[0.06] flex items-center justify-center">
            <RotateCcw className="h-4 w-4" />
          </button>
        )}
        <button type="button" onClick={() => setOpen(false)} title="Закрыть (Esc)" className="h-8 w-8 rounded-lg text-[var(--muted)] hover:bg-black/[0.06] flex items-center justify-center">
          <X className="h-4 w-4" />
        </button>
      </header>

      <div ref={scroller} className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {msgs.length === 0 && (
          <div className="pt-2">
            <div className="text-[15px] font-semibold text-[var(--ink)]">Чем помочь?</div>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--muted)]">
              Найду человека или мероприятие, открою нужный раздел, поставлю задачу, заведу мероприятие или резидента,
              переведу заявку по воронке, подготовлю рассылку. Всё, что меняет данные, сначала покажу карточкой — подтверждаете вы.
            </p>
            <div className="mt-4 flex flex-wrap gap-1.5">
              {starters.map(s => <Chip key={s} onClick={() => send(s)}>{s}</Chip>)}
            </div>
          </div>
        )}

        {msgs.map((m, idx) => m.role === "user" ? (
          <div key={m.id} className="flex justify-end">
            <div className="max-w-[85%] rounded-2xl rounded-br-md bg-[#111] text-white px-3.5 py-2 text-[13px] leading-relaxed whitespace-pre-wrap break-words">{m.content}</div>
          </div>
        ) : (
          <div key={m.id} className="space-y-2">
            {m.classification && <ClassBadge c={m.classification} fast={m.fast} />}
            {m.steps && m.steps.length > 0 && <Steps steps={m.steps} />}
            {m.pending && (
              <div className="flex items-center gap-2 text-[12.5px] text-[var(--muted)]">
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> {m.status}
              </div>
            )}
            {m.content && <Reply text={m.content} onLink={go} />}
            {m.error && <div className="text-[12.5px] text-red-600">{m.error}</div>}
            {m.proposals?.map(p => (
              <ProposalCard
                key={p.id} p={p}
                onChange={(key, value) => setProposal(m.id, p.id, x => ({ ...x, values: { ...x.values, [key]: value } }))}
                onRun={() => execute(m.id, p)}
                onCancel={() => cancel(m.id, p)}
                onOpen={go}
              />
            ))}
            {m.navigate && m.navigate.length > 0 && !m.pending && (
              <div className="flex flex-wrap gap-1.5">
                {m.navigate.map((n, i) => <Chip key={i} onClick={() => go(n)}><ExternalLink className="h-3 w-3" />{n.label}</Chip>)}
              </div>
            )}
            {idx === msgs.length - 1 && !m.pending && m.suggestions && m.suggestions.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {m.suggestions.map(s => <Chip key={s} onClick={() => send(s)}>{s}</Chip>)}
              </div>
            )}
          </div>
        ))}
      </div>

      <form
        onSubmit={e => { e.preventDefault(); send(text); }}
        className="shrink-0 border-t border-black/[0.06] p-3"
      >
        <div className="flex items-end gap-2 rounded-2xl border border-black/10 bg-white px-3 py-2 focus-within:ring-2 focus-within:ring-black/10">
          <textarea
            ref={input}
            value={text}
            rows={1}
            onChange={e => { setText(e.target.value); e.target.style.height = "auto"; e.target.style.height = `${Math.min(e.target.scrollHeight, 140)}px`; }}
            onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text); } }}
            placeholder="Например: поставь Петрову задачу позвонить в четверг"
            className="flex-1 resize-none bg-transparent text-[13px] leading-relaxed text-[var(--ink)] placeholder:text-[var(--faint)] focus:outline-none max-h-[140px] py-1"
          />
          {busy ? (
            <button type="button" onClick={() => abort.current?.abort()} title="Остановить" className="h-8 w-8 shrink-0 rounded-full bg-black/[0.08] text-[var(--ink)] flex items-center justify-center hover:bg-black/[0.12]">
              <Square className="h-3.5 w-3.5 fill-current" />
            </button>
          ) : (
            <button type="submit" disabled={!text.trim()} title="Отправить (Enter)" className="h-8 w-8 shrink-0 rounded-full bg-[#111] text-white flex items-center justify-center disabled:opacity-30 hover:bg-[#222]">
              <ArrowUp className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="mt-1.5 px-1 text-[10.5px] text-[var(--faint)]">Enter — отправить · Shift+Enter — новая строка · ⌘J — открыть и закрыть</div>
      </form>
    </section>
  );
}

// ── Части окна ───────────────────────────────────────────────────────────────

function Chip({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-1 rounded-full border border-black/10 bg-white/80 px-2.5 py-1 text-[12px] text-[var(--ink-soft)] hover:bg-white hover:border-black/20 transition-colors text-left">
      {children}
    </button>
  );
}

/** Что понял классификатор — видно, почему ассистент пошёл туда, куда пошёл */
function ClassBadge({ c, fast }: { c: Classification; fast?: boolean }) {
  const top = c.sections[0];
  return (
    <div className="flex flex-wrap items-center gap-1 text-[10.5px] text-[var(--subtle)]" title={`Классификатор${c.source === "rules" ? " (по ключевым словам — сервис недоступен)" : ""}: ${Math.round(c.intentConfidence * 100)}% уверенности, ${c.ms} мс`}>
      <span className="rounded-md bg-black/[0.05] px-1.5 py-0.5">{INTENT_LABEL[c.intent] ?? c.intent}</span>
      {top && top.p >= 0.3 && <span className="rounded-md bg-black/[0.05] px-1.5 py-0.5">{sectionLabel(top.key)}</span>}
      {fast && <span className="rounded-md bg-emerald-50 text-emerald-700 px-1.5 py-0.5">сразу, без ИИ</span>}
      {c.source === "rules" && <span className="rounded-md bg-amber-50 text-amber-700 px-1.5 py-0.5">по словам</span>}
    </div>
  );
}

function Steps({ steps }: { steps: Step[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="text-[11.5px] text-[var(--subtle)]">
      <button type="button" onClick={() => setOpen(o => !o)} className="inline-flex items-center gap-1 hover:text-[var(--muted)]">
        <ChevronRight className={cn("h-3 w-3 transition-transform", open && "rotate-90")} />
        {steps.length === 1 ? steps[0].label : `${steps.length} ${steps.length < 5 ? "шага" : "шагов"}`}
      </button>
      {open && (
        <ul className="mt-1 ml-4 space-y-0.5">
          {steps.map((s, i) => <li key={i} className={cn(!s.ok && "text-amber-700")}>{s.ok ? "· " : "! "}{s.label}</li>)}
        </ul>
      )}
    </div>
  );
}

/**
 * Текст ответа: строки, «— » списки, **жирный** и ссылки [текст](user:ID),
 * (lead:ID), (task:ID), (/путь). Разметку разбираем сами и в JSX — никакого
 * HTML от модели в странице
 */
function Reply({ text, onLink }: { text: string; onLink: (n: Nav) => void }) {
  const lines = text.split("\n");
  return (
    <div className="text-[13px] leading-relaxed text-[var(--ink)] space-y-1 break-words">
      {lines.map((line, i) => {
        const item = /^\s*(—|-|•)\s+/.exec(line);
        const body = item ? line.slice(item[0].length) : line;
        if (!body.trim()) return <div key={i} className="h-1.5" />;
        return item
          ? <div key={i} className="flex gap-1.5 pl-0.5"><span className="text-[var(--faint)]">—</span><span>{inline(body, onLink)}</span></div>
          : <p key={i}>{inline(body, onLink)}</p>;
      })}
    </div>
  );
}

function linkTarget(href: string, label: string): Nav | null {
  const m = /^(user|lead):(.+)$/.exec(href);
  if (m) return { card: { kind: m[1] as "user" | "lead", id: m[2] }, label };
  const t = /^task:(.+)$/.exec(href);
  if (t) return { href: `/tasks?task=${encodeURIComponent(t[1])}`, label };
  if (/^event:/.test(href)) return { href: "/events", label };
  if (href.startsWith("/") && !href.startsWith("//")) return { href, label };
  return null;
}

function inline(s: string, onLink: (n: Nav) => void): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    if (m[1]) out.push(<b key={m.index} className="font-semibold">{m[1]}</b>);
    else {
      const target = linkTarget(m[3], m[2]);
      out.push(target
        ? <button key={m.index} type="button" onClick={() => onLink(target)} className="font-medium underline decoration-black/20 underline-offset-2 hover:decoration-black/60">{m[2]}</button>
        : m[2]);
    }
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

function ProposalCard({ p, onChange, onRun, onCancel, onOpen }: {
  p: PState;
  onChange: (key: string, value: unknown) => void;
  onRun: () => void;
  onCancel: () => void;
  onOpen: (n: Nav) => void;
}) {
  const show = Array.isArray(p.values._show) ? (p.values._show as string[]) : null;
  const fields = p.fields.filter(f => !show || show.includes(f.key));
  const missing = fields.some(f => f.required && f.type !== "checkbox" && !String(p.values[f.key] ?? "").trim());
  const locked = p.state !== "ready";

  if (p.state === "done") {
    return (
      <div className="surface px-3.5 py-3 flex items-start gap-2.5">
        <span className="mt-0.5 h-5 w-5 rounded-full bg-emerald-500 text-white flex items-center justify-center shrink-0"><Check className="h-3 w-3" /></span>
        <div className="flex-1 min-w-0">
          <div className="text-[13px] font-medium text-[var(--ink)]">{p.result?.message ?? "Готово"}</div>
          {p.result?.open && (
            <button type="button" onClick={() => onOpen(p.result!.open!)} className="mt-1 inline-flex items-center gap-1 text-[12px] text-[var(--muted)] hover:text-[var(--ink)]">
              <ExternalLink className="h-3 w-3" /> {p.result.open.label}
            </button>
          )}
        </div>
      </div>
    );
  }
  if (p.state === "cancelled") {
    return <div className="text-[12px] text-[var(--subtle)] line-through decoration-black/20">{p.title} — отменено</div>;
  }

  return (
    <div className="surface overflow-hidden">
      <div className="surface-head px-3.5 py-2.5 text-[13px] font-semibold text-[var(--ink)]">{p.title}</div>
      <div className="px-3.5 py-3 space-y-3">
        {p.facts.length > 0 && (
          <dl className="space-y-1">
            {p.facts.map((f, i) => (
              <div key={i} className="flex gap-2 text-[12.5px]">
                <dt className="text-[var(--subtle)] shrink-0">{f.label}:</dt>
                <dd className="text-[var(--ink)] min-w-0 break-words">{f.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {fields.map(f => <FieldInput key={f.key} f={f} value={p.values[f.key]} disabled={locked} onChange={v => onChange(f.key, v)} />)}
        {p.warnings.map((w, i) => (
          <div key={i} className="flex gap-2 rounded-lg bg-amber-50 px-2.5 py-2 text-[12px] text-amber-800">
            <TriangleAlert className="h-3.5 w-3.5 mt-0.5 shrink-0" /> <span>{w}</span>
          </div>
        ))}
        {p.outward && (
          <div className="flex gap-2 rounded-lg bg-sky-50 px-2.5 py-2 text-[12px] text-sky-800">
            <Megaphone className="h-3.5 w-3.5 mt-0.5 shrink-0" /> <span>{p.outward}</span>
          </div>
        )}
        {p.error && <div className="rounded-lg bg-red-50 px-2.5 py-2 text-[12px] text-red-700">{p.error}</div>}
        <div className="flex items-center gap-2 pt-0.5">
          <Button size="sm" onClick={onRun} disabled={locked || missing}>
            {p.state === "running" && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
            {p.confirmLabel}
          </Button>
          <Button size="sm" variant="ghost" onClick={onCancel} disabled={locked}>Отменить</Button>
        </div>
      </div>
    </div>
  );
}

function FieldInput({ f, value, disabled, onChange }: { f: Field; value: unknown; disabled: boolean; onChange: (v: unknown) => void }) {
  const label = (
    <span className="block text-[11.5px] font-medium text-[var(--muted)] mb-1">
      {f.label}{f.required && <span className="text-red-500"> *</span>}
    </span>
  );
  const hint = f.hint ? <span className="block mt-1 text-[11px] text-[var(--subtle)]">{f.hint}</span> : null;
  const s = value === null || value === undefined ? "" : String(value);

  if (f.type === "checkbox") {
    return (
      <div className="flex items-center justify-between gap-3">
        <span className="text-[12.5px] text-[var(--ink-soft)]">{f.label}</span>
        <Switch checked={value === true} onChange={onChange} disabled={disabled} label={f.label} />
      </div>
    );
  }
  return (
    <label className="block">
      {label}
      {f.type === "textarea" ? (
        <Textarea value={s} disabled={disabled} rows={3} className="min-h-[72px]" onChange={e => onChange(e.target.value)} />
      ) : f.type === "select" ? (
        <NativeSelect value={s} disabled={disabled} className="w-full" onChange={e => onChange(e.target.value)}>
          {!f.options?.some(o => o.value === s) && <option value={s}>{s || "—"}</option>}
          {f.options?.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </NativeSelect>
      ) : (
        <Input
          type={f.type === "datetime" ? "datetime-local" : f.type === "date" ? "date" : f.type === "number" ? "number" : "text"}
          value={s}
          disabled={disabled}
          onChange={e => onChange(f.type === "number" ? (e.target.value === "" ? 0 : Number(e.target.value)) : e.target.value)}
        />
      )}
      {hint}
    </label>
  );
}
