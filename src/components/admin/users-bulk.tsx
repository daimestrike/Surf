"use client";

import { useEffect, useState } from "react";
import { CalendarClock, Shield, ShieldOff, Ban, UserCheck, X, ChevronDown, CalendarPlus } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { extendedUntil, formatUntil, months as monthsWord, parseUntilInput } from "@/lib/membership";
import { tracksMembership } from "@/lib/resident-state";
import { notify, ask } from "@/components/ui/feedback";

/** Что нужно о человеке для массовых действий */
export interface BulkUser {
  id: string; firstName: string; lastName: string | null;
  isStaff: boolean; stage: string; status: string; telegramId: string | null;
  paidUntil: string | null; isModerator: boolean;
}

interface Tariff { id: string; title: string; months: number; price: number }
interface BulkResult { done: number; skipped: Array<{ id: string; name: string; reason: string }> }

const name = (u: BulkUser) => `${u.firstName} ${u.lastName ?? ""}`.trim();

async function runBulk(ids: string[], action: Record<string, unknown>): Promise<BulkResult | { error: string }> {
  const res = await fetch("/api/users/bulk", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids, action }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) return { error: data?.error ?? `HTTP ${res.status}` };
  return data as BulkResult;
}

function summary(r: BulkResult, verb: string) {
  const head = `${verb}: ${r.done}`;
  if (r.skipped.length === 0) return head;
  return `${head}\nПропущено: ${r.skipped.length}\n\n${r.skipped.slice(0, 15).map(s => `• ${s.name} — ${s.reason}`).join("\n")}` +
    (r.skipped.length > 15 ? `\n…и ещё ${r.skipped.length - 15}` : "");
}

/**
 * Панель внизу экрана, пока в списке кто-то выбран: сколько выбрано и что
 * с ними сделать. Главное действие — продление членства, остальное в «Ещё».
 */
export function BulkBar({ selected, visibleCount, onSelectAll, onClear, onDone }: {
  selected: BulkUser[];
  visibleCount: number;
  onSelectAll: () => void;
  onClear: () => void;
  onDone: () => void;
}) {
  const [membership, setMembership] = useState<"extend" | "exact" | null>(null);
  const [busy, setBusy] = useState(false);
  if (selected.length === 0) return null;

  const simple = async (action: Record<string, unknown>, question: string, verb: string) => {
    if (!await ask(question)) return;
    setBusy(true);
    const r = await runBulk(selected.map(u => u.id), action);
    setBusy(false);
    if ("error" in r) { notify(`Не получилось\n\n${r.error}`); return; }
    notify(summary(r, verb));
    onDone();
  };

  const n = selected.length;
  const who = `${n} ${plural(n, "человек", "человека", "человек")}`;

  return (
    <>
      <div className="fixed inset-x-0 bottom-4 z-40 flex justify-center px-4 pointer-events-none">
        <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-2xl bg-[#111] text-white shadow-xl shadow-black/20 pl-4 pr-2 py-2 max-w-full">
          <span className="text-[13px] font-medium tabular-nums">Выбрано: {n}</span>
          {n < visibleCount && (
            <button onClick={onSelectAll} className="text-[12px] text-white/60 hover:text-white underline-offset-2 hover:underline">
              выбрать всех в списке ({visibleCount})
            </button>
          )}
          <div className="flex items-center gap-1.5 ml-auto">
            <button
              onClick={() => setMembership("extend")}
              disabled={busy}
              className="flex items-center gap-1.5 rounded-xl bg-white text-[#111] px-3 py-1.5 text-[13px] font-medium hover:bg-white/90 disabled:opacity-50"
            >
              <CalendarPlus className="h-3.5 w-3.5" />Продлить членство
            </button>
            <Menu align="end" trigger={
              <button disabled={busy} className="flex items-center gap-1 rounded-xl bg-white/10 hover:bg-white/20 px-3 py-1.5 text-[13px] font-medium disabled:opacity-50">
                {busy ? "Выполняю…" : "Ещё"}<ChevronDown className="h-3.5 w-3.5" />
              </button>
            }>
              <MenuItem icon={CalendarClock} onSelect={() => setMembership("exact")} hint="Одна дата окончания для всех выбранных">
                Задать дату окончания
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={Shield} onSelect={() => simple({ type: "moderator", value: true }, `Сделать модераторами ${who}?`, "Стали модераторами")}>
                Сделать модераторами
              </MenuItem>
              <MenuItem icon={ShieldOff} onSelect={() => simple({ type: "moderator", value: false }, `Снять «Модератор» с ${who}?`, "Сняли «Модератор»")}>
                Снять «Модератор»
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={UserCheck} onSelect={() => simple({ type: "access", status: "active" }, `Открыть доступ к боту для ${who}?`, "Доступ открыт")}>
                Открыть доступ к боту
              </MenuItem>
              <MenuItem icon={Ban} danger hint="Бот перестанет отвечать. Из клуба люди не выйдут"
                onSelect={() => simple({ type: "access", status: "blocked" }, `Закрыть доступ к боту для ${who}? Бот перестанет им отвечать.`, "Доступ закрыт")}>
                Закрыть доступ к боту
              </MenuItem>
            </Menu>
            <button onClick={onClear} title="Снять выбор" aria-label="Снять выбор" className="w-8 h-8 flex items-center justify-center rounded-xl text-white/60 hover:text-white hover:bg-white/10">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {membership && (
        <MembershipBulk
          mode={membership}
          users={selected}
          onClose={() => setMembership(null)}
          onDone={() => { setMembership(null); onDone(); }}
        />
      )}
    </>
  );
}

/**
 * Продление или точная дата для всех выбранных. До сохранения видно, у кого
 * какая дата станет: продление считается от конца оплаченного срока, так что у
 * каждого своя. Сотрудники и вышедшие пропускаются — им членство не ведут.
 */
function MembershipBulk({ mode: initialMode, users, onClose, onDone }: {
  mode: "extend" | "exact"; users: BulkUser[]; onClose: () => void; onDone: () => void;
}) {
  const [mode, setMode] = useState(initialMode);
  const [count, setCount] = useState(12);
  const [tariffs, setTariffs] = useState<Tariff[]>([]);
  const [tariffId, setTariffId] = useState("");
  const [amount, setAmount] = useState("");
  const [until, setUntil] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<BulkResult | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/tariffs").then(r => (r.ok ? r.json() : [])).then(t => { if (alive) setTariffs(Array.isArray(t) ? t : []); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const pickTariff = (id: string) => {
    setTariffId(id);
    const t = tariffs.find(x => x.id === id);
    if (t?.months) setCount(t.months);
    if (t?.price) setAmount(String(t.price));
  };

  const eligible = users.filter(tracksMembership);
  const skipped = users.filter(u => !tracksMembership(u));
  const exactDate = mode === "exact" ? parseUntilInput(until) : null;
  const newDate = (u: BulkUser) => (mode === "extend" ? extendedUntil(u.paidUntil, count) : exactDate);
  const ready = eligible.length > 0 && (mode === "extend" ? count >= 1 && count <= 60 : !!exactDate);

  const submit = async () => {
    setSaving(true);
    const action = mode === "extend"
      ? { type: "extend", months: count, tariffId: tariffId || undefined, amount: Number(amount) || 0, note }
      : { type: "set_until", paidUntil: until, note };
    const r = await runBulk(eligible.map(u => u.id), action);
    setSaving(false);
    if ("error" in r) { notify(`Не получилось\n\n${r.error}`); return; }
    setResult(r);
  };

  if (result) {
    const allSkipped = [
      ...skipped.map(u => ({ name: name(u), reason: u.isStaff ? "сотрудник — членства нет" : "вышел из клуба" })),
      ...result.skipped,
    ];
    return (
      <Modal open onClose={onDone} title="Готово">
        <div className="space-y-3">
          <p className="text-[13px] text-[#111]">
            {mode === "extend" ? `Продлили членство на ${monthsWord(count)}` : `Поставили дату ${exactDate ? formatUntil(exactDate) : ""}`}: {result.done}
          </p>
          {allSkipped.length > 0 && (
            <div className="rounded-xl bg-black/[0.03] px-3 py-2 text-[12px] text-[#4a4a4f] space-y-0.5">
              <p className="font-medium text-[#111]">Пропущены:</p>
              {allSkipped.map((s, i) => <p key={i}>{s.name} — {s.reason}</p>)}
            </div>
          )}
          <p className="text-[12px] text-[#6e6e73]">Каждое продление записано в историю членства на карточке.</p>
          <div className="flex justify-end"><Button onClick={onDone}>Закрыть</Button></div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal open onClose={onClose} title={`Членство: ${eligible.length} ${plural(eligible.length, "человек", "человека", "человек")}`} width="lg">
      <div className="space-y-3.5">
        <div className="flex gap-1.5">
          {([["extend", "Продлить"], ["exact", "Задать дату"]] as const).map(([key, label]) => (
            <button key={key} onClick={() => setMode(key)}
              className={`px-2.5 py-1.5 rounded-lg text-[12px] font-medium transition-colors ${mode === key ? "bg-[#111] text-white" : "bg-black/[0.04] text-[#4a4a4f] hover:bg-black/[0.07]"}`}>
              {label}
            </button>
          ))}
        </div>

        {mode === "extend" ? (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {[1, 3, 6, 12].map(n => (
                <button key={n} onClick={() => setCount(n)}
                  className={`px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors ${count === n ? "bg-black/[0.10] text-[#111]" : "bg-black/[0.04] text-[#4a4a4f] hover:bg-black/[0.07]"}`}>
                  {monthsWord(n)}
                </button>
              ))}
              <Input type="number" min={1} max={60} value={count} onChange={e => setCount(Math.round(Number(e.target.value)) || 0)} className="w-20 h-8" aria-label="Месяцев" />
            </div>
            <div className="grid sm:grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[12px] text-[#6e6e73]">Тариф (необязательно)</span>
                <select value={tariffId} onChange={e => pickTariff(e.target.value)}
                  className="w-full h-9 rounded-xl border border-black/[0.1] bg-white px-2.5 text-[13px] outline-none">
                  <option value="">не менять</option>
                  {tariffs.map(t => <option key={t.id} value={t.id}>{t.title}{t.months ? ` · ${monthsWord(t.months)}` : ""}</option>)}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[12px] text-[#6e6e73]">Сумма с каждого, ₽ (для истории)</span>
                <Input inputMode="numeric" value={amount} onChange={e => setAmount(e.target.value.replace(/\D/g, ""))} placeholder="0" />
              </label>
            </div>
            <p className="text-[12px] text-[#6e6e73]">Срок идёт от конца оплаченного периода: оплаченные дни не сгорают. У просроченных — от сегодня.</p>
          </div>
        ) : (
          <label className="block space-y-1">
            <span className="text-[12px] text-[#6e6e73]">Оплачено до (включительно)</span>
            <Input type="date" value={until} onChange={e => setUntil(e.target.value)} className="w-48" />
          </label>
        )}

        <label className="block space-y-1">
          <span className="text-[12px] text-[#6e6e73]">Комментарий в историю</span>
          <Input value={note} onChange={e => setNote(e.target.value)} placeholder={mode === "extend" ? "массовое продление" : "дата задана массово"} />
        </label>

        {/* Что станет у каждого — проверить до сохранения */}
        <div className="max-h-[38vh] overflow-y-auto rounded-xl border border-black/[0.07] divide-y divide-black/[0.04]">
          {eligible.map(u => {
            const next = newDate(u);
            return (
              <div key={u.id} className="flex items-center gap-3 px-3 py-1.5 text-[13px]">
                <span className="flex-1 min-w-0 truncate text-[#111]">{name(u)}</span>
                <span className="text-[#6e6e73] tabular-nums">{u.paidUntil ? formatUntil(u.paidUntil) : "не заведено"}</span>
                <span className="text-[#a1a1a6]">→</span>
                <span className="w-[84px] text-right font-medium tabular-nums text-[#111]">{next ? formatUntil(next) : "—"}</span>
              </div>
            );
          })}
          {skipped.map(u => (
            <div key={u.id} className="flex items-center gap-3 px-3 py-1.5 text-[13px] text-[#86868b]">
              <span className="flex-1 min-w-0 truncate">{name(u)}</span>
              <span>пропустим: {u.isStaff ? "сотрудник" : "вышел из клуба"}</span>
            </div>
          ))}
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Отмена</Button>
          <Button onClick={submit} disabled={!ready || saving}>
            {saving ? "Сохраняю…" : mode === "extend" ? `Продлить ${eligible.length}` : `Поставить дату ${eligible.length}`}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** Галочка выбора строки — поверх ссылки на карточку */
export function SelectBox({ checked, indeterminate, onChange, label }: {
  checked: boolean; indeterminate?: boolean; onChange: (v: boolean) => void; label: string;
}) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={checked}
      ref={el => { if (el) el.indeterminate = !!indeterminate && !checked; }}
      onChange={e => onChange(e.target.checked)}
      onClick={e => e.stopPropagation()}
      className="relative z-10 h-4 w-4 cursor-pointer rounded accent-[#111]"
    />
  );
}

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

