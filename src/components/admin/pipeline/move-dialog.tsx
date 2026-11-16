"use client";

import { useState } from "react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { DateTimePicker } from "@/components/ui/datetime-picker";
import { Input } from "@/components/ui/input";
import { todayDayInput } from "@/lib/msk";
import type { BoardCard, Column, Reason } from "./types";

export interface PendingMove {
  card: BoardCard;
  to: string;
  column: Column;
}

/**
 * Что нужно спросить перед переводом. Большинство переводов проходят молча;
 * три — нет: отказ и выход требуют причину (иначе аналитика по причинам пуста),
 * встреча — дату, оплата — подтверждения, потому что заводит резидента.
 */
export function needsDialog(to: string, fromKind: "lead" | "user"): boolean {
  return to === "rejected" || to === "left" || to === "meeting" || (to === "onboarding" && fromKind === "lead");
}

export function MoveDialog({
  pending, reasons, onCancel, onConfirm, busy,
}: {
  pending: PendingMove | null;
  reasons: Reason[];
  onCancel: () => void;
  onConfirm: (extra: { reason?: string; note?: string; meetingAt?: string | null; leftAt?: string }) => void;
  busy: boolean;
}) {
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [meetingAt, setMeetingAt] = useState("");
  const [leftOn, setLeftOn] = useState(() => todayDayInput());

  if (!pending) return null;
  const { card, to } = pending;
  const scope = to === "left" ? "leave" : "reject";
  const list = reasons.filter(r => r.scope === scope);
  const askReason = to === "rejected" || to === "left";
  const admit = to === "onboarding" && card.kind === "lead";

  const title = admit ? "Подтвердить оплату"
    : to === "rejected" ? "Отказ"
    : to === "left" ? "Выход из клуба"
    : "Встреча с основателями";

  const reset = () => { setReason(""); setNote(""); setMeetingAt(""); setLeftOn(todayDayInput()); };

  return (
    <Modal open onClose={() => { reset(); onCancel(); }} title={title}>
      <div className="space-y-3">
        <p className="text-[13px] text-[#3f3f44]">
          <span className="font-medium text-[#111]">{card.name}</span>
          {admit && <> — оплата подтверждена: заведём карточку резидента, начислим срок по тарифу{card.tariff ? ` «${card.tariff.title}»` : ""}, запустим внедрение и отправим ссылку в клубного бота.</>}
          {to === "rejected" && <> — заявка закрывается. Причина нужна для статистики: по ней видно, почему люди не доходят до клуба.</>}
          {to === "left" && <> — резидент выходит из клуба: доступ к боту закроется, из группы выйдет, открытые задачи снимутся.</>}
          {to === "meeting" && <> — если время уже согласовано, укажите его: бот напишет человеку дату.</>}
        </p>

        {askReason && (
          <div className="space-y-1.5">
            <p className="text-[11px] text-[#636366]">Причина</p>
            <div className="flex flex-wrap gap-1.5">
              {list.map(r => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setReason(r.label)}
                  className={`px-2.5 py-1 rounded-full text-[12px] border transition-colors ${reason === r.label ? "bg-[#111] text-white border-[#111]" : "bg-white/70 text-[#3f3f44] border-black/10 hover:bg-white"}`}
                >
                  {r.label}
                </button>
              ))}
              {list.length === 0 && <span className="text-[12px] text-[#86868b]">Справочник причин пуст — заполните его в настройках воронки</span>}
            </div>
          </div>
        )}

        {to === "left" && (
          <div className="space-y-1.5">
            <p className="text-[11px] text-[#636366]">Дата выхода — можно задним числом</p>
            <Input type="date" value={leftOn} max={todayDayInput()} onChange={e => setLeftOn(e.target.value)}
              aria-label="Дата выхода из клуба" className="h-9 w-auto text-[12.5px]" />
          </div>
        )}

        {to === "meeting" && (
          <div className="space-y-1.5">
            <p className="text-[11px] text-[#636366]">Дата и время встречи (по Москве), можно оставить пустым</p>
            <DateTimePicker value={meetingAt} onChange={setMeetingAt} />
          </div>
        )}

        <div className="space-y-1.5">
          <p className="text-[11px] text-[#636366]">Заметка</p>
          <Textarea value={note} onChange={e => setNote(e.target.value)} rows={2} placeholder="Что важно помнить" className="text-[12.5px]" />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" size="sm" onClick={() => { reset(); onCancel(); }}>Отменить</Button>
          <Button
            size="sm"
            disabled={busy || (askReason && !reason) || (to === "left" && !leftOn)}
            onClick={() => { onConfirm({ reason: reason || undefined, note: note || undefined, meetingAt: to === "meeting" ? (meetingAt || null) : undefined, leftAt: to === "left" ? leftOn : undefined }); reset(); }}
          >
            {busy ? "Сохраняем…" : admit ? "Подтвердить и завести резидента" : "Перевести"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
