"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { parseContact } from "@/lib/user-input";
import { todayDayInput } from "@/lib/msk";
import { extendedUntil, formatUntil, months as monthsWord } from "@/lib/membership";
import { notify } from "@/components/ui/feedback";

/**
 * Быстрое добавление резидента — одно окно вместо четырёх шагов.
 *
 * Раньше «Добавить» открывало форму на два десятка полей (контакты, анкета,
 * юрлицо, реквизиты, даты), а членство, группа и внедрение заводились потом
 * в карточке — каждое своей кнопкой. Здесь только то, без чего человека не
 * завести: имя, один контакт, кто он для клуба, тариф и группа. Всё уходит
 * одним запросом, и сразу открывается карточка с ссылкой-приглашением —
 * анкету и юрлицо дописывают там, когда они появятся.
 */

interface Tariff { id: string; title: string; price: number; months: number; isActive: boolean }
interface Group { id: string; name: string; isActive: boolean }

type Role = "resident" | "newcomer" | "staff";

const ROLES: ReadonlyArray<readonly [Role, string, string]> = [
  ["resident", "Резидент", "Уже в клубе — например, переносите из старого списка"],
  ["newcomer", "Новичок", "Только вступил: начнётся внедрение на 2 недели с задачами"],
  ["staff", "Сотрудник", "Работает в клубе: членство и группы не нужны"],
];

/** Выбор членства: без него, тариф по id или свой срок */
type Plan = "" | "custom" | string;

const CHIP = "px-2.5 py-1.5 rounded-lg text-[12px] font-medium transition-colors border";
const chip = (on: boolean) =>
  cn(CHIP, on ? "bg-[#111] text-white border-[#111]" : "bg-white/70 text-[#3f3f44] border-black/10 hover:bg-white");

function Label({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] font-medium text-[#636366] mb-1">{children}</p>;
}

export function QuickAddResident({ onCancel, onCreated }: {
  onCancel: () => void;
  /** Карточка создана — со свежим id; дальше страница решает, куда вести */
  onCreated: (user: { id: string }) => void;
}) {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [contact, setContact] = useState("");
  const [role, setRole] = useState<Role>("resident");
  const [plan, setPlan] = useState<Plan>("");
  const [months, setMonths] = useState(12);
  const [amount, setAmount] = useState("");
  const [groupId, setGroupId] = useState("");
  const [joinedAt, setJoinedAt] = useState("");
  const [joinedTouched, setJoinedTouched] = useState(false);
  const [tariffs, setTariffs] = useState<Tariff[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ text: string; existingId?: string } | null>(null);

  useEffect(() => {
    // Справочники необязательны: без них форма всё равно заведёт человека
    fetch("/api/tariffs").then(r => (r.ok ? r.json() : []))
      .then((list: Tariff[]) => setTariffs(list.filter(t => t.isActive && t.months > 0))).catch(() => {});
    fetch("/api/club-groups").then(r => (r.ok ? r.json() : null))
      .then(d => d && setGroups((d.groups as Group[]).filter(g => g.isActive))).catch(() => {});
  }, []);

  const parsed = parseContact(contact);
  const isStaff = role === "staff";

  const pickRole = (r: Role) => {
    setRole(r);
    // Новичок вступил сегодня; у старого резидента дата своя — её лучше
    // оставить пустой, чем выдумать. Руками введённую дату не трогаем
    if (!joinedTouched) setJoinedAt(r === "newcomer" ? todayDayInput() : "");
  };

  const pickPlan = (p: Plan) => {
    setPlan(p);
    const t = tariffs.find(x => x.id === p);
    // Тариф знает и срок, и цену — переспрашивать их незачем
    if (t) { setMonths(t.months); setAmount(t.price > 0 ? String(t.price) : ""); }
    if (p === "custom") setAmount("");
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsed.kind === "unknown") {
      setError({ text: "Контакт не похож ни на телефон, ни на ник в Telegram. Оставьте поле пустым или впишите номер или @ник." });
      return;
    }
    setSaving(true); setError(null);
    try {
      const res = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName, lastName,
          phone: parsed.kind === "phone" ? parsed.value : "",
          username: parsed.kind === "username" ? parsed.value : "",
          isStaff,
          newcomer: role === "newcomer",
          joinedAt: isStaff ? "" : joinedAt,
          membership: !isStaff && plan
            ? { months, tariffId: plan === "custom" ? undefined : plan, amount: Number(amount) || 0 }
            : undefined,
          groupIds: !isStaff && groupId ? [groupId] : [],
        }),
      });
      const data = await res.json().catch(() => null);
      // Форму не закрываем при ошибке — иначе введённое пропадёт
      if (!res.ok) { setError({ text: data?.error ?? `HTTP ${res.status}`, existingId: data?.existingId }); return; }
      if (data?.warning) notify(`Карточка заведена, но внедрение не запустилось: ${data.warning}`);
      onCreated(data);
    } catch {
      setError({ text: "Не удалось сохранить — проверьте соединение и попробуйте ещё раз" });
    } finally {
      setSaving(false);
    }
  };

  const until = plan ? extendedUntil(null, months) : null;

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <Label>Имя *</Label>
          <Input value={firstName} onChange={e => setFirstName(e.target.value)} required autoFocus />
        </div>
        <div>
          <Label>Фамилия</Label>
          <Input value={lastName} onChange={e => setLastName(e.target.value)} />
        </div>
      </div>

      {/* Одно поле вместо трёх: что вписали — то и распознаём */}
      <div>
        <Label>Телефон или ник в Telegram</Label>
        <Input
          value={contact}
          onChange={e => setContact(e.target.value)}
          placeholder="+7 900 123-45-67 или @username"
        />
        <p className={cn("text-[11px] mt-1", parsed.kind === "unknown" ? "text-amber-700" : "text-[#86868b]")}>
          {parsed.kind === "phone" && "Телефон — бот узнает резидента, когда тот поделится номером"}
          {parsed.kind === "username" && `Ник @${parsed.value}`}
          {parsed.kind === "unknown" && "Не похоже ни на телефон, ни на ник"}
          {parsed.kind === "none" && "Можно оставить пустым — после добавления будет ссылка-приглашение"}
        </p>
      </div>

      <div>
        <Label>Кто это</Label>
        <div className="flex flex-wrap gap-1.5">
          {ROLES.map(([key, label]) => (
            <button key={key} type="button" onClick={() => pickRole(key)} className={chip(role === key)}>{label}</button>
          ))}
        </div>
        <p className="text-[11px] text-[#86868b] mt-1">{ROLES.find(r => r[0] === role)?.[2]}</p>
      </div>

      {!isStaff && (
        <>
          <div>
            <Label>Членство</Label>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => pickPlan("")} className={chip(plan === "")}>Пока без членства</button>
              {tariffs.map(t => (
                <button key={t.id} type="button" onClick={() => pickPlan(t.id)} className={chip(plan === t.id)}>
                  {t.title}
                </button>
              ))}
              <button type="button" onClick={() => pickPlan("custom")} className={chip(plan === "custom")}>Свой срок</button>
            </div>

            {plan && until && (
              <div className="mt-2 rounded-[10px] bg-black/[0.03] px-3 py-2 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  {plan === "custom" && (
                    <Input
                      type="number" min={1} max={60} value={months}
                      onChange={e => setMonths(Math.max(1, Math.min(60, Number(e.target.value) || 1)))}
                      aria-label="Срок членства в месяцах"
                      className="w-20 h-8 text-[12px]"
                    />
                  )}
                  <span className="text-[12px] text-[#3f3f44]">
                    {monthsWord(months)} · до <b>{formatUntil(until)}</b>
                  </span>
                  <Input
                    type="number" min={0} value={amount}
                    onChange={e => setAmount(e.target.value)}
                    placeholder="Сумма, ₽"
                    aria-label="Сумма оплаты, ₽"
                    className="w-32 h-8 text-[12px] ml-auto"
                  />
                </div>
                <p className="text-[11px] text-[#86868b]">Срок считается от сегодня. Если оплачено раньше — точную дату поправите в карточке.</p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <Label>Группа</Label>
              <select
                value={groupId}
                onChange={e => setGroupId(e.target.value)}
                className="h-9 w-full rounded-xl border border-black/10 bg-white/80 px-3 text-[13px] text-[#111] focus:outline-none focus:ring-2 focus:ring-black/12"
              >
                <option value="">Без группы</option>
                {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </div>
            <div>
              <Label>В клубе с</Label>
              <Input type="date" value={joinedAt} max={todayDayInput()}
                onChange={e => { setJoinedAt(e.target.value); setJoinedTouched(true); }} />
            </div>
          </div>
        </>
      )}

      {error && (
        <div role="alert" className="rounded-[10px] bg-red-50 px-3 py-2 text-[12px] text-red-700">
          {error.text}
          {error.existingId && (
            <> · <Link href={`/users/${error.existingId}`} className="font-medium underline underline-offset-2">Открыть карточку</Link></>
          )}
        </div>
      )}

      <div className="flex items-center gap-2 pt-1">
        <p className="text-[11px] text-[#86868b] flex-1">
          Анкету, юрлицо и документы можно дописать потом — карточка откроется сразу после добавления.
        </p>
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>Отмена</Button>
        <Button type="submit" size="sm" disabled={saving || !firstName.trim()}>{saving ? "Добавляем…" : "Добавить"}</Button>
      </div>
    </form>
  );
}
