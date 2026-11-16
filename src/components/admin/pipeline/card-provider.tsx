"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Drawer } from "./drawer";
import { MoveDialog, needsDialog, type PendingMove } from "./move-dialog";
import { DeleteDialog } from "./delete-dialog";
import { type Board, type BoardCard, type Column, reasonOf } from "./types";
import { notify } from "@/components/ui/feedback";

/**
 * Карточка заявки/резидента — одна на всю панель.
 *
 * Раньше панель открывалась только с доски, а в остальных разделах человек
 * жил своей жизнью: дашборд вёл в «Продажи», список резидентов — на страницу,
 * группы — в никуда. Теперь любая ссылка `?card=lead:ID` или `?card=user:ID`
 * открывает ту же панель поверх текущей страницы, а действия в ней (стадия,
 * ответственный, группа) идут через одно место — этот провайдер. Страницы
 * подписываются на `version` и перечитывают свои данные после изменений.
 */

type Kind = "lead" | "user";

interface Ctx {
  board: Board | null;
  version: number;
  reload: () => Promise<void>;
  openCard: (kind: Kind, id: string) => void;
  closeCard: () => void;
  /** Перевод по ключу колонки; сам решает, нужен ли диалог */
  requestMove: (card: BoardCard, columnKey: string) => void;
  assign: (card: BoardCard, assigneeId: string | null) => Promise<void>;
  /** Удалить с подтверждением: окно само решит — удалить или убрать с доски */
  requestDelete: (card: BoardCard) => void;
  busy: boolean;
}

const CardCtx = createContext<Ctx | null>(null);

export function useCards(): Ctx {
  const ctx = useContext(CardCtx);
  if (!ctx) throw new Error("useCards вне CardProvider");
  return ctx;
}

const PARAM = "card";

function readParam(): { kind: Kind; id: string } | null {
  if (typeof window === "undefined") return null;
  const v = new URLSearchParams(window.location.search).get(PARAM);
  const m = /^(lead|user):(.+)$/.exec(v ?? "");
  return m ? { kind: m[1] as Kind, id: m[2] } : null;
}

function writeParam(v: string | null) {
  const url = new URL(window.location.href);
  if (v) url.searchParams.set(PARAM, v); else url.searchParams.delete(PARAM);
  window.history.replaceState(window.history.state, "", url);
}

export function CardProvider({ children }: { children: React.ReactNode }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [version, setVersion] = useState(0);
  const [selected, setSelected] = useState<{ kind: Kind; id: string } | null>(null);
  const [pending, setPending] = useState<PendingMove | null>(null);
  const [deleting, setDeleting] = useState<BoardCard | null>(null);
  const [busy, setBusy] = useState(false);
  const loading = useRef<Promise<void> | null>(null);

  const reload = useCallback(async () => {
    if (loading.current) return loading.current;
    loading.current = (async () => {
      try {
        const r = await fetch("/api/pipeline");
        if (r.ok) setBoard(await r.json());
      } finally {
        loading.current = null;
      }
    })();
    return loading.current;
  }, []);

  const bump = useCallback(async () => { await reload(); setVersion(v => v + 1); }, [reload]);

  // Открытие по адресу: ссылка из любого раздела, обновление страницы, «назад»
  useEffect(() => {
    const sync = () => { const p = readParam(); setSelected(p); if (p && !board) reload(); };
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openCard = useCallback((kind: Kind, id: string) => {
    setSelected({ kind, id });
    writeParam(`${kind}:${id}`);
    if (!board) reload();
  }, [board, reload]);

  const closeCard = useCallback(() => { setSelected(null); writeParam(null); }, []);

  const commitMove = useCallback(async (card: BoardCard, to: string, extra: Record<string, unknown> = {}) => {
    setBusy(true);
    const r = await fetch("/api/pipeline/move", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: card.kind, id: card.id, to, ...extra }),
    });
    setBusy(false);
    if (!r.ok) { notify(await reasonOf(r)); return; }
    const res = await r.json();
    if (res.userId && card.kind === "lead") {
      // Заявка стала резидентом — открываем уже его карточку
      setSelected({ kind: "user", id: res.userId });
      writeParam(`user:${res.userId}`);
      if (res.notifyError) notify(`Резидент заведён, но приглашение не дошло:\n${res.notifyError}`);
    } else if (res.notified === false && res.notifyError) {
      notify(`Стадия изменена, но сообщение человеку не дошло:\n${res.notifyError}`);
    }
    setPending(null);
    await bump();
  }, [bump]);

  const requestMove = useCallback((card: BoardCard, key: string) => {
    if (!board) return;
    const column: Column | undefined = board.columns.find(c => c.key === key) ?? board.columns.find(c => c.dropTo === key);
    if (!column?.dropTo) return;
    const to = card.kind === "lead" && column.key === "onboarding" ? "paid" : column.dropTo;
    if (to === card.stage) return;
    if (needsDialog(column.key, card.kind)) setPending({ card, to: column.key, column });
    else commitMove(card, to);
  }, [board, commitMove]);

  const assign = useCallback(async (card: BoardCard, assigneeId: string | null) => {
    const r = await fetch("/api/pipeline/assign", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: card.kind, id: card.id, assigneeId }) });
    if (!r.ok) { notify(await reasonOf(r)); return; }
    await bump();
  }, [bump]);

  const selectedCard = useMemo(
    () => (selected && board ? board.cards.find(c => c.kind === selected.kind && c.id === selected.id) ?? null : null),
    [selected, board]
  );

  const requestDelete = useCallback((card: BoardCard) => setDeleting(card), []);

  const value = useMemo<Ctx>(() => ({ board, version, reload: bump, openCard, closeCard, requestMove, assign, requestDelete, busy }),
    [board, version, bump, openCard, closeCard, requestMove, assign, requestDelete, busy]);

  return (
    <CardCtx.Provider value={value}>
      {children}
      {selectedCard && board && (
        <Drawer card={selectedCard} board={board} onClose={closeCard} onChanged={bump} onMove={requestMove} onAssign={assign} onDelete={requestDelete} />
      )}
      {selected && board && !selectedCard && (
        // Заявка могла стать резидентом — тогда открываем его; иначе карточку удалили
        <MissingCard selected={selected} onResolve={openCard} onClose={closeCard} />
      )}
      <DeleteDialog
        card={deleting}
        onClose={() => setDeleting(null)}
        // Удалённую карточку закрываем сразу — иначе панель покажет «не найдена»
        onDone={async () => { if (deleting && selected?.kind === deleting.kind && selected.id === deleting.id) closeCard(); await bump(); }}
        onMoveLeft={card => requestMove(card, "left")}
      />
      {board && (
        <MoveDialog
          pending={pending} reasons={board.reasons} busy={busy}
          onCancel={() => setPending(null)}
          onConfirm={extra => pending && commitMove(pending.card, pending.card.kind === "lead" && pending.to === "onboarding" ? "paid" : pending.column.dropTo!, extra)}
        />
      )}
    </CardCtx.Provider>
  );
}

function MissingCard({ selected, onResolve, onClose }: { selected: { kind: Kind; id: string }; onResolve: (kind: Kind, id: string) => void; onClose: () => void }) {
  const [gone, setGone] = useState(false);
  useEffect(() => {
    let alive = true;
    (async () => {
      if (selected.kind === "lead") {
        const r = await fetch(`/api/leads/${selected.id}`);
        const lead = r.ok ? await r.json() : null;
        if (alive && lead?.userId) { onResolve("user", lead.userId); return; }
      }
      // Резидента нет на доске — сотрудник или заблокирован руками. Карточка у
      // него есть, просто не воронки: ведём на полную, а возврат — сюда же, но
      // без ?card, иначе вернувшись мы снова попали бы в эту же развилку
      if (selected.kind === "user") {
        const r = await fetch(`/api/users/${selected.id}/card`);
        if (alive && r.ok) {
          const here = new URL(window.location.href);
          here.searchParams.delete("card");
          window.location.href = `/users/${selected.id}?from=${encodeURIComponent(here.pathname + here.search)}`;
          return;
        }
      }
      if (alive) setGone(true);
    })();
    return () => { alive = false; };
  }, [selected, onResolve]);
  useEffect(() => { if (!gone) return; const t = setTimeout(onClose, 1500); return () => clearTimeout(t); }, [gone, onClose]);
  if (!gone) return null;
  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 rounded-xl bg-[#111] text-white text-[13px] px-4 py-2 shadow-lg">
      Карточка не найдена — возможно, её удалили
    </div>
  );
}

/**
 * Кнопка, открывающая карточку поверх текущей страницы.
 * Кнопка, а не ссылка: её кладут и внутрь строк-ссылок (список резидентов),
 * а <a> внутри <a> в HTML запрещён. Адрес при этом всё равно обновляется —
 * `?card=…` можно скопировать и открыть заново
 */
export function CardLink({ kind, id, className, children, title }: { kind: Kind; id: string; className?: string; children: React.ReactNode; title?: string }) {
  const { openCard } = useCards();
  return (
    <button
      type="button"
      title={title}
      className={className}
      onClick={e => { e.preventDefault(); e.stopPropagation(); openCard(kind, id); }}
    >
      {children}
    </button>
  );
}
