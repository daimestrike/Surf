"use client";

import { useState } from "react";
import { Trash2, Lock, AlertTriangle } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { useIsSuperAdmin } from "@/components/admin/role-context";
import { type BoardCard, reasonOf } from "./types";

interface History { dialogs: number; registrations: number; payments: number; invoices: number; profile: boolean }

const historyText = (h: History) => [
  h.payments ? `платежей: ${h.payments}` : "",
  h.invoices ? `счетов: ${h.invoices}` : "",
  h.registrations ? `записей на мероприятия: ${h.registrations}` : "",
  h.dialogs ? `сообщений в диалогах: ${h.dialogs}` : "",
  h.profile ? "анкета нетворкинга" : "",
].filter(Boolean).join(", ");

/**
 * Удаление человека из воронки — всегда через подтверждение.
 *
 * Заявку удаляем целиком: это лишние или тестовые карточки из бота продаж.
 * Карточку резидента — только пустую и только супер-админ: за платежами и
 * диалогами стоит история, её не вернуть. Такого человека вместо удаления
 * убираем с доски — закрываем доступ к боту (заблокированных доска не
 * показывает) или переводим в «Вышел»
 */
export function DeleteDialog({ card, onClose, onDone, onMoveLeft }: {
  card: BoardCard | null;
  onClose: () => void;
  onDone: () => Promise<void> | void;
  onMoveLeft: (card: BoardCard) => void;
}) {
  const superAdmin = useIsSuperAdmin();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [history, setHistory] = useState<{ id: string; text: string } | null>(null);

  if (!card) return null;
  const isLead = card.kind === "lead";
  // Резидента удаляет только супер-админ — остальным сразу предлагаем убрать с доски
  const canDelete = isLead || superAdmin;
  const blocked = history?.id === card.id ? history.text : null;

  const close = () => { if (busy) return; setError(""); setHistory(null); onClose(); };
  const finish = async () => { setError(""); setHistory(null); await onDone(); onClose(); };

  const remove = async () => {
    setBusy(true); setError("");
    const r = await fetch(isLead ? `/api/leads/${card.id}` : `/api/users/${card.id}`, { method: "DELETE" });
    if (r.ok) { setBusy(false); await finish(); return; }
    const d = await r.clone().json().catch(() => null);
    setBusy(false);
    if (r.status === 409 && d?.history) { setHistory({ id: card.id, text: historyText(d.history) || "есть история" }); return; }
    setError(await reasonOf(r));
  };

  const block = async () => {
    setBusy(true); setError("");
    const r = await fetch(`/api/users/${card.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "blocked" }) });
    setBusy(false);
    if (!r.ok) { setError(await reasonOf(r)); return; }
    await finish();
  };

  return (
    <Modal open onClose={close} title={isLead ? "Удалить заявку?" : blocked || !canDelete ? "Убрать с доски?" : "Удалить резидента?"}>
      <div className="space-y-3">
        <div className="rounded-xl bg-black/[0.03] px-3 py-2.5">
          <p className="text-[14px] font-medium text-[#111]">{card.name}</p>
          <p className="text-[12px] text-[#8e8e93]">{[card.phone, card.username && `@${card.username.replace(/^@/, "")}`].filter(Boolean).join(" · ") || (isLead ? "заявка из бота продаж" : "резидент")}</p>
        </div>

        {isLead && (
          <p className="text-[13px] text-[#333] leading-relaxed">
            Заявка пропадёт из воронки вместе со своими задачами и историей этапов. <b>Вернуть её будет нельзя.</b>
          </p>
        )}

        {!isLead && !blocked && canDelete && (
          <p className="text-[13px] text-[#333] leading-relaxed">
            Карточка резидента удалится совсем — с задачами, группами и историей этапов. <b>Вернуть её будет нельзя.</b>
            <span className="block mt-1.5 text-[12px] text-[#8e8e93]">Если за человеком есть платежи, диалоги или записи на мероприятия, удалить не дадим — предложим убрать с доски.</span>
          </p>
        )}

        {!isLead && (blocked || !canDelete) && (
          <div className="space-y-2">
            {blocked ? (
              <p className="flex gap-2 text-[13px] text-amber-800 bg-amber-50 rounded-xl px-3 py-2.5">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>Удалить нельзя — потеряется история: {blocked}.</span>
              </p>
            ) : (
              <p className="text-[12.5px] text-[#8e8e93]">Удалять карточки резидентов может только супер-админ.</p>
            )}
            <p className="text-[13px] text-[#333] leading-relaxed">
              Можно убрать с доски: закрыть доступ к боту — карточка и история останутся в «Резидентах». Если человек ушёл из клуба — лучше перевести в «Вышел» с причиной.
            </p>
          </div>
        )}

        {error && <p className="text-[12.5px] text-red-600">{error}</p>}

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <Button variant="outline" onClick={close} disabled={busy}>Отмена</Button>
          {!isLead && (blocked || !canDelete) ? (
            <>
              {card.column !== "left" && <Button variant="outline" disabled={busy} onClick={() => { close(); onMoveLeft(card); }}>Перевести в «Вышел»</Button>}
              <Button onClick={block} disabled={busy}><Lock className="h-3.5 w-3.5" />{busy ? "Убираем…" : "Закрыть доступ"}</Button>
            </>
          ) : (
            <Button variant="destructive" onClick={remove} disabled={busy}><Trash2 className="h-3.5 w-3.5" />{busy ? "Удаляем…" : "Удалить"}</Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
