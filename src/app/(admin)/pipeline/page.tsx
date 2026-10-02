"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { SquareKanban, Search, Settings2, Loader2, ChevronDown, ChevronRight } from "lucide-react";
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
export default function PipelinePage() {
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

  if (!board) return <div className="flex justify-center py-20"><Loader2 className="h-6 w-6 animate-spin text-[#bbb]" /></div>;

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
          <span className="text-[12px] text-[#999]">{leadTotal} в работе · {userTotal} в клубе</span>
          <PageHelp title="Воронка резидента" description="Одна доска на весь путь человека: от заявки в боте продаж до выхода из клуба." sections={HELP} />
        </div>
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#bbb]" />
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
        <Link href="/pipeline/settings" className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg border border-black/10 bg-white/80 text-[12.5px] text-[#555] hover:bg-white">
          <Settings2 className="h-3.5 w-3.5" />Настройки
        </Link>
      </div>

      {/* Доска */}
      <div className="-mx-5 lg:-mx-6 px-5 lg:px-6 overflow-x-auto pb-3">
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
            <button onClick={() => setShowTerminal(s => !s)} className="flex items-center gap-1.5 text-[12px] text-[#888] hover:text-[#111] px-1">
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
      </div>


      {dragging && ghost && (
        <div className="fixed z-[60] pointer-events-none surface px-3 py-2 shadow-xl rotate-[2deg] w-[200px]" style={{ left: ghost.x + 12, top: ghost.y - 16 }}>
          <p className="text-[13px] font-medium text-[#111] truncate">{dragging.name}</p>
          <p className="text-[10.5px] text-[#999]">{over ? "отпустите, чтобы перевести" : "тяните в колонку"}</p>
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
          <span className="text-[11px] text-[#999] tabular-nums shrink-0">{cards.length}</span>
        </div>
        <p className="text-[10.5px] text-[#aaa] mt-1 leading-snug">{col.hint}</p>
      </div>
      <div className="px-2 pb-2 space-y-2 overflow-y-auto min-h-[60px]">
        {cards.map(c => (
          <PipelineCard key={c.kind + c.id} card={c} dragging={dragging?.id === c.id && dragging.kind === c.kind}
            onPointerDown={e => onPointerDown(c, e)} />
        ))}
        {cards.length === 0 && <p className="text-[11px] text-[#ccc] text-center py-4">пусто</p>}
      </div>
    </div>
  );
}

const HELP = [
  { icon: "🧭", title: "Слева заявки, справа резиденты", body: "Пунктирная линия — граница клуба. Заявка, перетянутая во «Внедрение», становится резидентом: заводится карточка, начисляется срок по тарифу, отправляется ссылка в клубного бота." },
  { icon: "🖱️", title: "Перетаскивание", body: "Тяните карточку в колонку. Отказ и выход спросят причину, встреча — дату. Колонка «Истекает» вычисляется по дате оплаты — в неё ничего не бросить, продлите членство в карточке." },
  { icon: "👤", title: "Ответственный", body: "У каждой карточки есть сотрудник. Передача — в карточке; если у сотрудника указан Telegram ID (в «Администраторах»), он получит уведомление." },
  { icon: "📄", title: "Договор и счёт", body: "В карточке заявки: загрузите файл и нажмите «Отправить» — бот продаж пришлёт его человеку. Отправка счёта сама переводит заявку в «Ждём оплату»." },
  { icon: "✅", title: "Внедрение", body: "При входе резидента заводятся задачи по шаблону из настроек. Шаги для резидента бот отправит сам в назначенный день, шаги для менеджера придут утренним дайджестом." },
];
