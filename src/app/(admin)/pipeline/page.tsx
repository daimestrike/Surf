"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { SquareKanban, Search, Settings2, Loader2, ChevronDown, ChevronRight, Columns3, Rows3 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { PageHelp } from "@/components/ui/page-help";
import { cn } from "@/lib/utils";
import { PipelineCard } from "@/components/admin/pipeline/card";
import { useCards } from "@/components/admin/pipeline/card-provider";
import { type BoardCard, type Column } from "@/components/admin/pipeline/types";

/**
 * Воронка резидента — одна доска от первого касания до выхода из клуба.
 *
 * Слева — заявки из бота продаж, справа — резиденты. Граница между ними —
 * подтверждение оплаты: карточка заявки при перетаскивании во «Внедрение»
 * становится карточкой резидента. Всё остальное (группы, задачи, договоры,
 * диалоги) открывается из карточки, чтобы не бегать по разделам.
 */
/**
 * Вид доски: колонки слева направо или этапы сверху вниз. Одиннадцать колонок
 * не помещаются в экран, и листать вбок неудобно — особенно колесом мыши и
 * на ноутбуке. Выбор запоминается в браузере; без хранилища — до перезагрузки
 */
type View = "board" | "list";
const VIEW_KEY = "pipeline-view";
let memoryView: View = "board";
const readView = (): View => {
  try { return localStorage.getItem(VIEW_KEY) === "list" ? "list" : localStorage.getItem(VIEW_KEY) === "board" ? "board" : memoryView; }
  catch { return memoryView; }
};
const subscribeView = (notify: () => void) => {
  window.addEventListener("storage", notify);
  window.addEventListener(VIEW_KEY, notify);
  return () => { window.removeEventListener("storage", notify); window.removeEventListener(VIEW_KEY, notify); };
};
function saveView(v: View) {
  memoryView = v;
  try { localStorage.setItem(VIEW_KEY, v); } catch { /* приватный режим — останется в памяти */ }
  window.dispatchEvent(new Event(VIEW_KEY));
}

export default function PipelinePage() {
  const view = useSyncExternalStore(subscribeView, readView, () => "board" as View);
  const { board, reload, openCard, requestMove } = useCards();
  const [q, setQ] = useState("");
  const [groupId, setGroupId] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [showTerminal, setShowTerminal] = useState(false);
  /** Пустые колонки сворачиваются в полоску — иначе одиннадцать колонок не влезают. Клик раскрывает */
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [dragging, setDragging] = useState<BoardCard | null>(null);
  const [over, setOver] = useState<string | null>(null);
  /** Позиция «призрака» карточки под курсором во время перетаскивания */
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);

  // Доску держит провайдер: он же обновляет её после действий в карточке
  useEffect(() => { if (!board) reload(); }, [board, reload]);

  const cards = useMemo(() => {
    if (!board) return [];
    const needle = q.trim().toLowerCase();
    return board.cards.filter(c =>
      (!needle || c.name.toLowerCase().includes(needle) || (c.phone ?? "").includes(needle) || (c.username ?? "").toLowerCase().includes(needle)) &&
      (!groupId || (c.groups ?? (c.group ? [c.group] : [])).some(g => g.id === groupId)) &&
      (!assigneeId || (assigneeId === "none" ? !c.assignee : c.assignee?.id === assigneeId))
    );
  }, [board, q, groupId, assigneeId]);

  const byColumn = useMemo(() => {
    const m = new Map<string, BoardCard[]>();
    for (const c of cards) m.set(c.column, [...(m.get(c.column) ?? []), c]);
    return m;
  }, [cards]);

  /** Куда карточку можно бросить: заявку — по своим колонкам и во «Внедрение», резидента — по своим */
  const dropTarget = (card: BoardCard, col: Column): string | null => {
    if (!col.dropTo) return null;
    if (card.kind === "lead") {
      if (col.side === "user") return col.key === "onboarding" ? "onboarding" : null;
      return col.dropTo;
    }
    return col.side === "user" ? col.dropTo : null;
  };

  /**
   * Перетаскивание на pointer-событиях, а не на HTML5 drag-and-drop:
   * нативный drag не стартует на тачпадах и планшетах, теряется во вложенных
   * скроллах и не отличим от клика. Здесь: нажали — двинули на 6px — тянем
   * «призрак», колонка под курсором подсвечивается, отпустили — перевод.
   * Без движения — обычный клик, открывающий карточку.
   */
  const startDrag = (card: BoardCard, e: React.PointerEvent) => {
    if (e.button !== 0 || !board) return;
    const startX = e.clientX, startY = e.clientY;
    let active = false;
    let overKey: string | null = null;
    const columns = board.columns;

    const columnAt = (x: number, y: number): Column | null => {
      const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-column]");
      const key = el?.dataset.column;
      return key ? columns.find(c => c.key === key) ?? null : null;
    };

    const onMove = (ev: PointerEvent) => {
      if (!active) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
        active = true;
        setDragging(card);
        document.body.style.userSelect = "none";
        document.body.style.cursor = "grabbing";
      }
      setGhost({ x: ev.clientX, y: ev.clientY });
      const col = columnAt(ev.clientX, ev.clientY);
      const ok = col && col.key !== card.column && !!dropTarget(card, col);
      const key = ok ? col!.key : null;
      if (key !== overKey) { overKey = key; setOver(key); }
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      if (!active) { openCard(card.kind, card.id); return; }
      setDragging(null); setOver(null); setGhost(null);
      const col = columnAt(ev.clientX, ev.clientY);
      if (col && col.key !== card.column && dropTarget(card, col)) requestMove(card, col.key);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  // ── Рендер ───────────────────────────────────────────────────────────────────

  if (!board) return <div className="flex justify-center py-20"><Loader2 className="h-6 w-6 animate-spin text-[#86868b]" /></div>;

  const work = board.columns.filter(c => !c.terminal);
  const terminal = board.columns.filter(c => c.terminal);
  const count = (key: string) => byColumn.get(key)?.length ?? 0;
  const leadTotal = cards.filter(c => c.kind === "lead" && c.column !== "rejected").length;
  const userTotal = cards.filter(c => c.kind === "user" && c.column !== "left").length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2.5 mr-auto">
          <SquareKanban className="h-5 w-5 text-[#111]" />
          <h1 className="font-heading font-bold text-[20px] text-[#111] tracking-[-0.02em]">Воронка</h1>
          <span className="text-[12px] text-[#6e6e73]">{leadTotal} в работе · {userTotal} в клубе</span>
          <PageHelp title="Воронка резидента" description="Одна доска на весь путь человека: от заявки в боте продаж до выхода из клуба." sections={HELP} />
        </div>
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#86868b]" />
          <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Имя, телефон, @ник" className="h-8 pl-8 w-[200px] text-[12.5px]" />
        </div>
        <select className="h-8 rounded-lg border border-black/10 bg-white/80 px-2 text-[12.5px]" value={groupId} onChange={e => setGroupId(e.target.value)}>
          <option value="">Все группы</option>
          {board.groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <select className="h-8 rounded-lg border border-black/10 bg-white/80 px-2 text-[12.5px]" value={assigneeId} onChange={e => setAssigneeId(e.target.value)}>
          <option value="">Все ответственные</option>
          <option value="none">Без ответственного</option>
          {board.admins.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <div className="flex rounded-lg border border-black/10 bg-white/80 p-0.5" role="group" aria-label="Вид доски">
          {([["board", "Колонками", Columns3], ["list", "Списком", Rows3]] as const).map(([key, label, Icon]) => (
            <button key={key} onClick={() => saveView(key)} title={key === "board" ? "Этапы слева направо" : "Этапы сверху вниз — листать вниз, а не вбок"}
              className={cn("h-7 px-2 inline-flex items-center gap-1.5 rounded-md text-[12px] transition-colors", view === key ? "bg-[#111] text-white" : "text-[#545458] hover:text-[#111]")}>
              <Icon className="h-3.5 w-3.5" /><span className="hidden sm:inline">{label}</span>
            </button>
          ))}
        </div>
        <Link href="/pipeline/settings" className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg border border-black/10 bg-white/80 text-[12.5px] text-[#3f3f44] hover:bg-white">
          <Settings2 className="h-3.5 w-3.5" />Настройки
        </Link>
      </div>

      {view === "list" && (
        <ListView
          work={work} terminal={terminal} byColumn={byColumn} over={over} dragging={dragging}
          canDropOn={col => (dragging ? !!dropTarget(dragging, col) && col.key !== dragging.column : false)}
          onPointerDown={startDrag}
        />
      )}

      {/* Доска */}
      {view === "board" && <div className="-mx-5 lg:-mx-6 px-5 lg:px-6 overflow-x-auto pb-3">
        <div className="flex gap-3 min-w-max items-start">
          {work.map((col, i) => {
            const isBoundary = i > 0 && work[i - 1].side !== col.side;
            const canDrop = dragging ? !!dropTarget(dragging, col) && col.key !== dragging.column : false;
            // Свёрнутая колонка остаётся свёрнутой и во время перетаскивания:
            // иначе доска сдвигается под курсором, и карточка падает не туда.
            // Полоска принимает карточку сама
            const collapsed = count(col.key) === 0 && !expanded.has(col.key);
            return (
              <div key={col.key} className={cn("flex items-start gap-3", isBoundary && "pl-3 border-l-2 border-dashed border-black/10")}>
                {collapsed ? (
                  <button
                    data-column={col.key}
                    onClick={() => !dragging && setExpanded(e => new Set(e).add(col.key))}
                    title={`${col.label} — пусто. Нажмите, чтобы раскрыть`}
                    className={cn(
                      "w-9 h-[220px] shrink-0 rounded-2xl flex items-center justify-center transition-all",
                      over === col.key ? "bg-black/[0.08] ring-2 ring-[#111]/20 w-12" : "bg-black/[0.025] hover:bg-black/[0.05]",
                      dragging && !canDrop && "opacity-40"
                    )}
                  >
                    <span className={cn("text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap", col.tone)} style={{ writingMode: "vertical-rl", transform: "rotate(180deg)" }}>
                      {col.label}
                    </span>
                  </button>
                ) : (
                <ColumnView
                  col={col} cards={byColumn.get(col.key) ?? []}
                  isOver={over === col.key} disabled={!!dragging && !canDrop}
                  dragging={dragging}
                  onPointerDown={startDrag}
                />
                )}
              </div>
            );
          })}

          {/* Отказ и выход: свёрнуты, чтобы не отвлекать, но на них можно бросить карточку */}
          <div className="flex flex-col gap-2 w-[220px] shrink-0">
            <button onClick={() => setShowTerminal(s => !s)} className="flex items-center gap-1.5 text-[12px] text-[#636366] hover:text-[#111] px-1">
              {showTerminal ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              Отказ {count("rejected")} · Вышли {count("left")}
            </button>
            {(showTerminal || dragging) && terminal.map(col => {
              const canDrop = dragging ? !!dropTarget(dragging, col) && col.key !== dragging.column : false;
              return (
                <ColumnView
                  key={col.key} col={col} cards={byColumn.get(col.key) ?? []}
                  isOver={over === col.key} disabled={!!dragging && !canDrop}
                  dragging={dragging} compact
                  onPointerDown={startDrag}
                />
              );
            })}
          </div>
        </div>
      </div>}

      {dragging && ghost && (
        <div className="fixed z-[60] pointer-events-none surface px-3 py-2 shadow-xl rotate-[2deg] w-[200px]" style={{ left: ghost.x + 12, top: ghost.y - 16 }}>
          <p className="text-[13px] font-medium text-[#111] truncate">{dragging.name}</p>
          <p className="text-[10.5px] text-[#6e6e73]">{over ? "отпустите, чтобы перевести" : "тяните в колонку"}</p>
        </div>
      )}
    </div>
  );
}

function ColumnView({
  col, cards, isOver, disabled, dragging, compact, onPointerDown,
}: {
  col: Column; cards: BoardCard[]; isOver: boolean; disabled: boolean; dragging: BoardCard | null; compact?: boolean;
  onPointerDown: (c: BoardCard, e: React.PointerEvent) => void;
}) {
  return (
    <div
      data-column={col.key}
      className={cn(
        "w-[220px] shrink-0 rounded-2xl transition-all flex flex-col",
        compact ? "max-h-[50vh]" : "max-h-[calc(100vh-170px)]",
        isOver ? "bg-black/[0.06] ring-2 ring-[#111]/20" : "bg-black/[0.025]",
        disabled && "opacity-40"
      )}
    >
      <div className="px-3 pt-2.5 pb-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <span className={cn("text-[11px] font-semibold px-2 py-0.5 rounded-full truncate", col.tone)}>{col.label}</span>
          <span className="text-[11px] text-[#6e6e73] tabular-nums shrink-0">{cards.length}</span>
        </div>
        <p className="text-[10.5px] text-[#86868b] mt-1 leading-snug">{col.hint}</p>
      </div>
      <div className="px-2 pb-2 space-y-2 overflow-y-auto min-h-[60px]">
        {cards.map(c => (
          <PipelineCard key={c.kind + c.id} card={c} dragging={dragging?.id === c.id && dragging.kind === c.kind}
            onPointerDown={e => onPointerDown(c, e)} />
        ))}
        {cards.length === 0 && <p className="text-[11px] text-[#a1a1a6] text-center py-4">пусто</p>}
      </div>
    </div>
  );
}

/**
 * Этапы сверху вниз: заявки, затем резиденты, внизу — отказ и выход.
 * Карточки внутри этапа — сеткой. Пустой этап свёрнут в строку, но карточку
 * на него бросить можно: перетаскивание то же, что на доске
 */
function ListView({ work, terminal, byColumn, over, dragging, canDropOn, onPointerDown }: {
  work: Column[]; terminal: Column[]; byColumn: Map<string, BoardCard[]>;
  over: string | null; dragging: BoardCard | null;
  canDropOn: (col: Column) => boolean;
  onPointerDown: (c: BoardCard, e: React.PointerEvent) => void;
}) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [showTerminal, setShowTerminal] = useState(false);
  const toggle = (key: string) => setClosed(s => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });

  const stage = (col: Column) => {
    const list = byColumn.get(col.key) ?? [];
    const open = list.length > 0 && !closed.has(col.key);
    return (
      <section key={col.key} data-column={col.key}
        className={cn("rounded-2xl transition-all", over === col.key ? "bg-black/[0.06] ring-2 ring-[#111]/20" : "bg-black/[0.025]", dragging && !canDropOn(col) && "opacity-40")}>
        <button onClick={() => list.length && toggle(col.key)} className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left">
          {list.length > 0
            ? (open ? <ChevronDown className="h-3.5 w-3.5 text-[#86868b] shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 text-[#86868b] shrink-0" />)
            : <span className="w-3.5 shrink-0" />}
          <span className={cn("text-[11.5px] font-semibold px-2 py-0.5 rounded-full shrink-0", col.tone)}>{col.label}</span>
          <span className="text-[12px] text-[#6e6e73] tabular-nums shrink-0">{list.length}</span>
          <span className="text-[11px] text-[#86868b] truncate hidden sm:block">{list.length ? col.hint : "пусто"}</span>
        </button>
        {open && (
          <div className="px-2.5 pb-2.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {list.map(c => (
              <PipelineCard key={c.kind + c.id} card={c} dragging={dragging?.id === c.id && dragging.kind === c.kind}
                onPointerDown={e => onPointerDown(c, e)} />
            ))}
          </div>
        )}
      </section>
    );
  };

  const leads = work.filter(c => c.side !== "user");
  const users = work.filter(c => c.side === "user");
  return (
    <div className="space-y-5">
      {([["Заявки", leads], ["Резиденты", users]] as const).map(([title, cols]) => {
        if (!cols.length) return null;
        const empty = cols.filter(c => !(byColumn.get(c.key)?.length));
        return (
          <div key={title} className="space-y-2">
            <p className="text-[11px] uppercase tracking-wide text-[#86868b] font-medium px-1">{title}</p>
            {/* Пустые этапы — одной строкой плашек: семь пустых полос занимали
                пол-экрана. Бросить карточку на плашку можно, как на колонку */}
            {empty.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 px-1">
                <span className="text-[11px] text-[#86868b] mr-0.5">пусто:</span>
                {empty.map(col => (
                  <span key={col.key} data-column={col.key} title={col.hint}
                    className={cn("text-[11px] font-semibold px-2 py-1 rounded-full transition-all", col.tone,
                      over === col.key && "ring-2 ring-[#111]/30 scale-105", dragging && !canDropOn(col) && "opacity-40")}>
                    {col.label}
                  </span>
                ))}
              </div>
            )}
            {cols.filter(c => byColumn.get(c.key)?.length).map(stage)}
          </div>
        );
      })}
      <div className="space-y-2">
        <button onClick={() => setShowTerminal(s => !s)} className="flex items-center gap-1.5 text-[12px] text-[#636366] hover:text-[#111] px-1">
          {showTerminal ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          Отказ {byColumn.get("rejected")?.length ?? 0} · Вышли {byColumn.get("left")?.length ?? 0}
        </button>
        {(showTerminal || dragging) && terminal.map(stage)}
      </div>
    </div>
  );
}

const HELP = [
  { icon: "↕️", title: "Колонками или списком", body: "Переключатель вверху справа. «Списком» — этапы сверху вниз, листать вниз, а не вбок; перетаскивание работает так же. Выбор запоминается в этом браузере." },
  { icon: "🧭", title: "Слева заявки, справа резиденты", body: "Пунктирная линия — граница клуба. Заявка, перетянутая во «Внедрение», становится резидентом: заводится карточка, начисляется срок по тарифу, отправляется ссылка в клубного бота." },
  { icon: "🖱️", title: "Перетаскивание", body: "Тяните карточку в колонку. Отказ и выход спросят причину, встреча — дату. Колонка «Истекает» вычисляется по дате оплаты — в неё ничего не бросить, продлите членство в карточке." },
  { icon: "🗑️", title: "Удалить лишнего", body: "Кнопка «⋯» на карточке или корзина в открытой карточке. Перед удалением спросим подтверждение. Заявку удаляем целиком. Резидента удаляет только супер-админ и только пустую карточку; если есть платежи, диалоги или записи — предложим убрать с доски: закрыть доступ к боту или перевести в «Вышел»." },
  { icon: "👤", title: "Ответственный", body: "У каждой карточки есть сотрудник. Передача — в карточке; если у сотрудника указан Telegram ID (в «Администраторах»), он получит уведомление." },
  { icon: "📄", title: "Договор и счёт", body: "В карточке заявки: загрузите файл и нажмите «Отправить» — бот продаж пришлёт его человеку. Отправка счёта сама переводит заявку в «Ждём оплату»." },
  { icon: "✅", title: "Внедрение", body: "При входе резидента заводятся задачи по шаблону из настроек. Шаги для резидента бот отправит сам в назначенный день, шаги для менеджера придут утренним дайджестом." },
];
