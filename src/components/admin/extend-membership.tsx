"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { reasonOf } from "@/components/admin/user-form";
import { formatUntil, toUntilInput, extendedUntil, months as monthsWord } from "@/lib/membership";
import { notify } from "@/components/ui/feedback";

export interface MembershipTariff { id: string; title: string; price: number; months: number }

/** Что окну нужно знать о резиденте: срок и прошлый тариф для подстановки суммы */
export interface ExtendTarget {
  id: string;
  firstName?: string; lastName?: string | null;
  paidUntil: string | null;
  tariffId: string | null;
  tariff: { price: number } | null;
}


/**
 * Продление членства.
 *
 * Срок считается от конца текущего периода, если он ещё идёт: оплаченные дни
 * при досрочном продлении сгорать не должны. Дату показываем до нажатия —
 * менеджер видит результат заранее и не проверяет его потом в карточке.
 */
export function ExtendMembership({
  open, onClose, card, tariffs, onDone,
}: {
  open: boolean; onClose: () => void; card: ExtendTarget; tariffs: MembershipTariff[]; onDone: () => void;
}) {
  const [mode, setMode] = useState<"extend" | "exact">("extend");
  const [count, setCount] = useState(12);
  const [tariffId, setTariffId] = useState(card.tariffId ?? "");
  // Сумма подставляется из уже выбранного тарифа: чаще всего продлевают тем же,
  // чем платили в прошлый раз, и перебивать цену руками не нужно
  const [amount, setAmount] = useState(card.tariff?.price ? String(card.tariff.price) : "");
  const [note, setNote] = useState("");
  const [until, setUntil] = useState(toUntilInput(card.paidUntil));
  const [saving, setSaving] = useState(false);

  const pickTariff = (id: string) => {
    setTariffId(id);
    const t = tariffs.find(x => x.id === id);
    if (!t) return;
    // Тариф знает и срок, и цену — переспрашивать их у менеджера незачем
    if (t.months > 0) setCount(t.months);
    if (t.price > 0) setAmount(String(t.price));
  };

  const submit = async () => {
    setSaving(true);
    const res = await fetch(`/api/users/${card.id}/membership`, {
      method: mode === "extend" ? "POST" : "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        mode === "extend"
          ? { months: count, tariffId: tariffId || undefined, amount: Number(amount) || 0, note }
          : { paidUntil: until, tariffId, note }
      ),
    });
    setSaving(false);
    if (!res.ok) { notify(`Не удалось сохранить\n\n${await reasonOf(res)}`); return; }
    onDone();
  };

  const preview = extendedUntil(card.paidUntil, count);

  return (
    <Modal open={open} onClose={onClose} title={card.firstName ? `Членство: ${card.firstName} ${card.lastName ?? ""}`.trim() : "Членство в клубе"}>
      <div className="space-y-3.5">
        <div className="flex gap-1.5">
          {([["extend", "Продлить"], ["exact", "Задать дату"]] as const).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setMode(key)}
              className={`px-2.5 py-1.5 rounded-lg text-[12px] font-medium transition-colors ${
                mode === key ? "bg-[#111] text-white" : "bg-black/[0.04] text-[#4a4a4f] hover:bg-black/[0.07]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {mode === "extend" ? (
          <>
            <div className="flex flex-wrap gap-1.5">
              {[1, 3, 6, 12].map(n => (
                <button
                  key={n}
                  onClick={() => setCount(n)}
                  className={`px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors ${
                    count === n ? "bg-black/[0.10] text-[#111]" : "bg-black/[0.04] text-[#4a4a4f] hover:bg-black/[0.07]"
                  }`}
                >
                  {monthsWord(n)}
                </button>
              ))}
              <Input
                type="number" min={1} max={60} value={count}
                onChange={e => setCount(Math.max(1, Math.min(60, Number(e.target.value) || 1)))}
                className="w-20 h-[30px] text-[12px]"
              />
            </div>
            <p className="text-[12px] text-[#3f3f44] rounded-[10px] bg-black/[0.03] px-3 py-2">
              {card.paidUntil
                ? <>Сейчас оплачено до <b>{formatUntil(card.paidUntil)}</b> → станет <b>{formatUntil(preview)}</b></>
                : <>Членство начнётся сегодня и будет действовать до <b>{formatUntil(preview)}</b></>}
            </p>
          </>
        ) : (
          <div>
            <label className="text-[11px] font-medium text-[#636366] block mb-1">Оплачено до</label>
            <Input type="date" value={until} onChange={e => setUntil(e.target.value)} />
            <p className="text-[11px] text-[#86868b] mt-1">
              Пустое поле снимает членство: резидент перестанет попадать в напоминания о продлении.
              Статус доступа к боту при этом не меняется.
            </p>
          </div>
        )}

        <div>
          <label className="text-[11px] font-medium text-[#636366] block mb-1">Тариф</label>
          <select
            value={tariffId}
            onChange={e => pickTariff(e.target.value)}
            className="h-9 w-full rounded-xl border border-black/10 bg-white/80 px-3 text-[13px] text-[#111] focus:outline-none focus:ring-2 focus:ring-black/12"
          >
            <option value="">Не указан</option>
            {tariffs.map(t => (
              <option key={t.id} value={t.id}>
                {t.title}{t.months > 0 ? ` · ${monthsWord(t.months)}` : ""}{t.price > 0 ? ` · ${t.price.toLocaleString("ru-RU")} ₽` : ""}
              </option>
            ))}
          </select>
        </div>

        {mode === "extend" && (
          <div>
            <label className="text-[11px] font-medium text-[#636366] block mb-1">Сумма, ₽</label>
            <Input type="number" min={0} value={amount} onChange={e => setAmount(e.target.value)} placeholder="0" />
          </div>
        )}

        <div>
          <label className="text-[11px] font-medium text-[#636366] block mb-1">Примечание</label>
          <Input value={note} onChange={e => setNote(e.target.value)} placeholder="Например: оплатил наличными на встрече" />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" size="sm" onClick={onClose}>Отмена</Button>
          <Button size="sm" onClick={submit} disabled={saving}>{saving ? "Сохранение…" : "Сохранить"}</Button>
        </div>
      </div>
    </Modal>
  );
}
