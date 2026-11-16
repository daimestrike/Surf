"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Plus, Pencil, Trash2, Repeat, Sparkles, X, ChevronDown, Wallet, AlertTriangle } from "lucide-react";
import { Stat, Bars, Panel } from "@/components/admin/charts";
import { cn } from "@/lib/utils";
import { EXPENSE_CATEGORIES, REPEATS, categoryColor } from "@/lib/expenses";
import { notify, ask as askConfirm } from "@/components/ui/feedback";

/**
 * Финансы клуба: выручка против расходов, прибыль, во что клуб обходится
 * каждый месяц и разбор ИИ. Расходы вписываются здесь же — разовые и
 * повторяющиеся (ФОТ, аренда, подписки). Только для супер-админа.
 */

interface Month { key: string; label: string; revenue: number; expenses: number; planned: number; profit: number }
interface Row { key: string; label: string; value: number; share?: number | null }
interface ExpenseRow {
  id: string; title: string; category: string; categoryLabel: string; amount: number; repeat: string; repeatLabel: string;
  startDate: string; endDate: string | null; person: string; note: string; monthly: number; inPeriod: number; active: boolean;
}
interface Pnl {
  from: string; to: string;
  months: Month[];
  totals: { revenue: number; expenses: number; planned: number; profit: number; margin: number | null };
  revenueBySource: Row[];
  byCategory: Row[];
  payroll: { spent: number; monthly: number; shareOfRevenue: number | null };
  commitments: { monthly: number; byCategory: Row[]; recurring: number };
  typical: { revenue: number; membership: number; expenses: number };
  residents: { paying: number; perResident: number | null; breakEven: number | null };
  bank: { balance: number | null; fetchedAt: string | null; runwayMonths: number | null };
  receivables: { mastermind: number; invoices: number };
  expenses: ExpenseRow[];
}
interface Advice { id: string; status: "pending" | "done" | "error"; question: string; periodFrom: string; periodTo: string; answer: string; error: string; adminName: string; createdAt: string }

const rub = (n: number) => `${n.toLocaleString("ru-RU")} ₽`;
const short = (n: number) => Math.abs(n) >= 1_000_000 ? `${(n / 1_000_000).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} млн` : Math.abs(n) >= 10_000 ? `${Math.round(n / 1000).toLocaleString("ru-RU")} тыс` : n.toLocaleString("ru-RU");
const day = (iso: string) => new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Moscow" });
const dayInput = (iso: string | null) => iso ? new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow" }).format(new Date(iso)) : "";
const todayInput = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow" }).format(new Date());

const REVENUE = "#1baf7a", COSTS = "#eb6834";

export function FinanceTab({ query }: { query: string }) {
  const [d, setD] = useState<Pnl | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Partial<ExpenseRow> | null>(null);

  const load = useCallback(async () => {
    const r = await fetch(`/api/analytics/pnl?${query}`);
    if (r.ok) { setD(await r.json()); setError(""); }
    else setError((await r.json().catch(() => null))?.error ?? "Не удалось загрузить финансы");
  }, [query]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load(); }, [load]);

  if (error) return <p className="text-[12px] text-red-600">{error}</p>;
  if (!d) return <div className="flex justify-center py-20"><Loader2 className="h-6 w-6 animate-spin text-[#86868b]" /></div>;

  const t = d.totals;
  const empty = d.expenses.length === 0;

  return (
    <div className="space-y-4">
      {empty && (
        <div className="surface p-5 flex flex-wrap items-center gap-4">
          <div className="w-10 h-10 rounded-xl bg-amber-50 flex items-center justify-center"><Wallet className="h-5 w-5 text-amber-600" /></div>
          <div className="flex-1 min-w-[220px]">
            <p className="text-[14px] font-semibold text-[#111]">Внесите расходы — и здесь появится прибыль</p>
            <p className="text-[12px] text-[#6e6e73]">ФОТ, аренда, реклама, сервисы. Повторяющиеся вписываются один раз — дальше считаются сами каждый месяц.</p>
          </div>
          <button onClick={() => setEditing({ category: "payroll", repeat: "monthly" })} className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[#111] text-white text-[13px] font-medium hover:bg-black">
            <Plus className="h-4 w-4" />Начать с ФОТ
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Выручка" value={rub(t.revenue)} hint="членство, мероприятия, мастермайнды, счета" />
        <Stat label="Расходы" value={rub(t.expenses)} hint={t.planned > 0 ? `ещё ${rub(t.planned)} в плане до конца периода` : "внесённые вами"} />
        <Stat label="Прибыль" value={rub(t.profit)} tone={empty ? undefined : t.profit >= 0 ? "good" : "bad"} hint={empty ? "без расходов — это просто выручка" : "выручка минус расходы"} />
        <Stat label="Маржа" value={t.margin} suffix="%" tone={t.margin === null || empty ? undefined : t.margin >= 20 ? "good" : t.margin >= 0 ? "warn" : "bad"} hint="доля прибыли в выручке" />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Обходится в месяц" value={rub(d.commitments.monthly)} hint={d.payroll.monthly ? `из них ФОТ ${rub(d.payroll.monthly)}` : `${d.commitments.recurring} повторяющихся статей`} />
        <Stat label="Безубыточность" value={d.residents.breakEven ?? "—"} suffix={d.residents.breakEven ? "резидентов" : undefined}
          tone={d.residents.breakEven ? (d.residents.paying >= d.residents.breakEven ? "good" : "bad") : undefined}
          hint={d.residents.perResident ? `платят ${d.residents.paying} · членство ≈ ${rub(d.residents.perResident)}/мес с человека` : "нужны расходы и оплаты членства за 3 месяца"} />
        <Stat label="Обычный месяц" value={rub(d.typical.revenue - d.typical.expenses)} tone={d.typical.revenue - d.typical.expenses >= 0 ? "good" : "bad"}
          hint={`среднее за 3 прошлых месяца: ${short(d.typical.revenue)} − ${short(d.typical.expenses)}`} />
        <Stat label="На счетах" value={d.bank.balance === null ? null : rub(d.bank.balance)}
          hint={d.bank.balance === null ? "подключите банк в «Счетах и оплатах»" : d.bank.runwayMonths !== null ? `хватит на ${d.bank.runwayMonths.toLocaleString("ru-RU")} мес. при текущем минусе` : "клуб в плюсе — запас не тает"} />
      </div>

      <div className="grid lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-4">
        <Panel title="Выручка и расходы по месяцам" hint="план — будущие платежи этого периода, в прибыль ещё не входят">
          <Bars unit=" ₽" series={[
            { name: "Выручка", color: REVENUE, data: d.months.map(m => ({ label: m.label, value: m.revenue })) },
            { name: "Расходы", color: COSTS, data: d.months.map(m => ({ label: m.label, value: m.expenses })) },
          ]} />
          <div className="overflow-x-auto -mx-1">
            <table className="w-full text-[12px] tabular-nums">
              <tbody>
                <tr className="text-[#6e6e73]">
                  <td className="px-1 py-1">Прибыль</td>
                  {d.months.map(m => (
                    <td key={m.key} className={cn("px-1 py-1 text-right font-medium", m.profit > 0 ? "text-emerald-700" : m.profit < 0 ? "text-red-600" : "text-[#a1a1a6]")}>
                      <span className="block text-[10px] font-normal text-[#86868b]">{m.label}</span>{short(m.profit)}
                    </td>
                  ))}
                </tr>
                {d.months.some(m => m.planned > 0) && (
                  <tr className="text-[#86868b]">
                    <td className="px-1 py-1">План расходов</td>
                    {d.months.map(m => <td key={m.key} className="px-1 py-1 text-right">{m.planned ? short(m.planned) : ""}</td>)}
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="Куда уходят деньги" hint={`за период · ${rub(t.expenses)}`}>
          <Breakdown rows={d.byCategory} total={t.expenses} />
          {d.payroll.shareOfRevenue !== null && d.payroll.spent > 0 && (
            <p className="text-[12px] text-[#545458]">ФОТ — <strong>{d.payroll.shareOfRevenue}%</strong> от выручки</p>
          )}
          <div className="pt-2 border-t border-black/[0.05]">
            <p className="text-[11px] font-medium text-[#6e6e73] mb-2">Выручка по источникам</p>
            <Breakdown rows={d.revenueBySource.filter(r => r.value > 0).map((r, i) => ({ ...r, share: t.revenue ? Math.round(r.value / t.revenue * 1000) / 10 : null, color: ["#1baf7a", "#2a78d6", "#7c5cd6", "#eda100"][i] }))} total={t.revenue} />
          </div>
        </Panel>
      </div>

      <Expenses rows={d.expenses} onEdit={setEditing} onChanged={load} />

      <AdvicePanel query={query} />

      {editing && <ExpenseForm initial={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}

/** Полоса долей и список под ней */
function Breakdown({ rows, total }: { rows: Array<Row & { color?: string }>; total: number }) {
  if (!rows.length || total <= 0) return <p className="text-[12px] text-[#a1a1a6]">Пока пусто</p>;
  return (
    <div className="space-y-2.5">
      <div className="flex h-2.5 rounded-full overflow-hidden bg-black/[0.05]">
        {rows.map(r => <div key={r.key} style={{ width: `${(r.value / total) * 100}%`, background: r.color ?? categoryColor(r.key) }} title={`${r.label}: ${rub(r.value)}`} />)}
      </div>
      <div className="space-y-1.5">
        {rows.map(r => (
          <div key={r.key} className="flex items-center gap-2 text-[12px]">
            <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: r.color ?? categoryColor(r.key) }} />
            <span className="text-[#3a3a3c] truncate flex-1">{r.label}</span>
            <span className="text-[#86868b] tabular-nums">{r.share ?? ""}{r.share !== null && r.share !== undefined ? "%" : ""}</span>
            <span className="text-[#1d1d1f] tabular-nums w-24 text-right">{rub(r.value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

const TEMPLATES: Array<{ label: string; draft: Partial<ExpenseRow> }> = [
  { label: "Зарплата", draft: { category: "payroll", repeat: "monthly", title: "Зарплата" } },
  { label: "Взносы с ФОТ", draft: { category: "taxes", repeat: "monthly", title: "Страховые взносы с ФОТ" } },
  { label: "Аренда", draft: { category: "rent", repeat: "monthly", title: "Аренда офиса" } },
  { label: "Реклама", draft: { category: "marketing", repeat: "monthly", title: "Реклама" } },
  { label: "Подписка", draft: { category: "services", repeat: "monthly", title: "" } },
  { label: "Разовый расход", draft: { category: "other", repeat: "once", title: "" } },
];

function Expenses({ rows, onEdit, onChanged }: { rows: ExpenseRow[]; onEdit: (e: Partial<ExpenseRow>) => void; onChanged: () => void }) {
  const [showOld, setShowOld] = useState(false);
  const recurring = rows.filter(r => r.repeat !== "once");
  const once = rows.filter(r => r.repeat === "once");
  const ended = recurring.filter(r => !r.active);
  const live = recurring.filter(r => r.active);

  const remove = async (r: ExpenseRow) => {
    if (!await askConfirm(`Удалить «${r.title}»? Он пропадёт из всех месяцев, и прошлых тоже.\n\nЕсли расход просто закончился — лучше поставьте дату окончания.`)) return;
    const res = await fetch(`/api/analytics/expenses/${r.id}`, { method: "DELETE" });
    if (res.ok) onChanged(); else notify((await res.json().catch(() => null))?.error ?? "Не удалось удалить");
  };

  const line = (r: ExpenseRow) => (
    <div key={r.id} className={cn("grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1.6fr)_140px_120px_110px_64px] gap-x-3 gap-y-0.5 items-center px-3 py-2.5", !r.active && r.repeat !== "once" && "opacity-55")}>
      <div className="min-w-0">
        <p className="text-[13px] font-medium text-[#111] truncate">{r.title}{r.person && <span className="font-normal text-[#6e6e73]"> · {r.person}</span>}</p>
        <p className="text-[11px] text-[#6e6e73] truncate">
          <span className="inline-block w-2 h-2 rounded-sm mr-1 align-middle" style={{ background: categoryColor(r.category) }} />
          {r.categoryLabel}{r.note && ` · ${r.note}`}
        </p>
      </div>
      <p className="text-[13px] text-right sm:text-left tabular-nums text-[#111]">{rub(r.amount)}</p>
      <p className="hidden sm:block text-[12px] text-[#545458]">
        {r.repeat === "once" ? day(r.startDate) : <><Repeat className="inline h-3 w-3 mr-1 -mt-0.5" />{r.repeatLabel.toLowerCase()}</>}
      </p>
      <p className="hidden sm:block text-[11px] text-[#6e6e73]">
        {r.repeat === "once" ? "" : r.endDate ? `до ${day(r.endDate)}` : `с ${day(r.startDate)}`}
      </p>
      <div className="col-span-2 sm:col-span-1 flex justify-end gap-1">
        <button onClick={() => onEdit(r)} aria-label={`Изменить ${r.title}`} className="h-7 w-7 rounded-lg hover:bg-black/[0.05] flex items-center justify-center"><Pencil className="h-3.5 w-3.5 text-[#545458]" /></button>
        <button onClick={() => remove(r)} aria-label={`Удалить ${r.title}`} className="h-7 w-7 rounded-lg hover:bg-red-50 flex items-center justify-center"><Trash2 className="h-3.5 w-3.5 text-[#c0392b]" /></button>
      </div>
    </div>
  );

  return (
    <Panel title="Расходы" hint="повторяющиеся считаются сами каждый месяц; закончился — поставьте дату окончания"
      right={<button onClick={() => onEdit({ category: "other", repeat: "monthly" })} className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-[#111] text-white text-[12px] font-medium hover:bg-black"><Plus className="h-3.5 w-3.5" />Расход</button>}>
      <div className="flex flex-wrap gap-1.5">
        {TEMPLATES.map(t => (
          <button key={t.label} onClick={() => onEdit({ ...t.draft })}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full border border-black/10 bg-white/70 text-[12px] text-[#333] hover:bg-white">
            <Plus className="h-3 w-3" />{t.label}
          </button>
        ))}
      </div>

      {rows.length === 0 ? <p className="text-[12px] text-[#a1a1a6]">Расходов пока нет</p> : (
        <div className="space-y-3">
          {live.length > 0 && (
            <div>
              <p className="text-[11px] font-medium text-[#6e6e73] mb-1.5">Каждый месяц и регулярно · {rub(live.reduce((s, r) => s + r.monthly, 0))} в месяц</p>
              <div className="rounded-xl border border-black/[0.06] divide-y divide-black/[0.05]">{live.map(line)}</div>
            </div>
          )}
          {once.length > 0 && (
            <div>
              <p className="text-[11px] font-medium text-[#6e6e73] mb-1.5">Разовые</p>
              <div className="rounded-xl border border-black/[0.06] divide-y divide-black/[0.05]">{[...once].sort((a, b) => b.startDate.localeCompare(a.startDate)).map(line)}</div>
            </div>
          )}
          {ended.length > 0 && (
            <div>
              <button onClick={() => setShowOld(v => !v)} className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6e6e73] hover:text-[#111]">
                <ChevronDown className={cn("h-3 w-3 transition-transform", showOld && "rotate-180")} />Закончились или ещё не начались · {ended.length}
              </button>
              {showOld && <div className="mt-1.5 rounded-xl border border-black/[0.06] divide-y divide-black/[0.05]">{ended.map(line)}</div>}
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

function ExpenseForm({ initial, onClose, onSaved }: { initial: Partial<ExpenseRow>; onClose: () => void; onSaved: () => void }) {
  const known = EXPENSE_CATEGORIES.some(c => c.key === initial.category);
  const [f, setF] = useState({
    title: initial.title ?? "",
    category: known ? initial.category! : initial.category ? "custom" : "other",
    custom: known ? "" : initial.category ?? "",
    amount: initial.amount ? String(initial.amount) : "",
    repeat: initial.repeat ?? "monthly",
    startDate: dayInput(initial.startDate ?? null) || todayInput(),
    endDate: dayInput(initial.endDate ?? null),
    person: initial.person ?? "",
    note: initial.note ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF(v => ({ ...v, [k]: e.target.value }));
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.focus(); }, []);

  const amount = Number(f.amount.replace(/\s/g, "").replace(",", "."));
  const repeat = REPEATS.find(r => r.key === f.repeat)!;
  const perMonth = repeat.perMonth && amount > 0 ? Math.round(amount * repeat.perMonth) : 0;

  const save = async () => {
    setBusy(true); setError("");
    const body = {
      title: f.title, category: f.category === "custom" ? f.custom : f.category, amount: f.amount, repeat: f.repeat,
      startDate: f.startDate, endDate: f.repeat === "once" ? null : f.endDate || null, person: f.person, note: f.note,
    };
    const r = await fetch(initial.id ? `/api/analytics/expenses/${initial.id}` : "/api/analytics/expenses", {
      method: initial.id ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    setBusy(false);
    if (r.ok) onSaved(); else setError((await r.json().catch(() => null))?.error ?? "Не удалось сохранить");
  };

  const field = "h-9 w-full rounded-xl border border-black/10 bg-white px-3 text-[13px] outline-none focus:border-black/30";
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/30 p-3" onClick={onClose}>
      <form role="dialog" aria-modal="true" aria-label="Расход" onClick={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); save(); }}
        className="w-full max-w-lg max-h-full overflow-y-auto rounded-2xl bg-white shadow-2xl p-5 space-y-3.5">
        <div className="flex items-center">
          <h2 className="font-heading text-[16px] font-bold text-[#111]">{initial.id ? "Изменить расход" : "Новый расход"}</h2>
          <button type="button" onClick={onClose} aria-label="Закрыть" className="ml-auto h-8 w-8 rounded-full bg-black/[0.05] flex items-center justify-center"><X className="h-4 w-4" /></button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {EXPENSE_CATEGORIES.map(c => (
            <button key={c.key} type="button" onClick={() => setF(v => ({ ...v, category: c.key }))} title={c.hint}
              className={cn("inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border text-[12px]", f.category === c.key ? "border-[#111] bg-[#111] text-white" : "border-black/10 text-[#333] hover:bg-black/[0.03]")}>
              <span className="w-2 h-2 rounded-sm" style={{ background: c.color }} />{c.label}
            </button>
          ))}
          <button type="button" onClick={() => setF(v => ({ ...v, category: "custom" }))}
            className={cn("h-7 px-2.5 rounded-full border text-[12px]", f.category === "custom" ? "border-[#111] bg-[#111] text-white" : "border-black/10 text-[#333] hover:bg-black/[0.03]")}>Своя…</button>
        </div>
        {f.category === "custom" && <input value={f.custom} onChange={set("custom")} placeholder="Название категории" maxLength={40} className={field} />}

        <label className="block space-y-1">
          <span className="text-[12px] text-[#545458]">Что это</span>
          <input ref={first} value={f.title} onChange={set("title")} maxLength={120} className={field}
            placeholder={f.category === "payroll" ? "Зарплата менеджера" : f.category === "rent" ? "Аренда офиса" : "Например, Тильда"} />
        </label>
        {f.category === "payroll" && (
          <label className="block space-y-1">
            <span className="text-[12px] text-[#545458]">Сотрудник или должность</span>
            <input value={f.person} onChange={set("person")} maxLength={80} className={field} placeholder="Операционный директор" />
          </label>
        )}

        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-[12px] text-[#545458]">Сумма за раз, ₽</span>
            <input value={f.amount} onChange={set("amount")} inputMode="decimal" className={field} placeholder="80 000" />
          </label>
          <label className="block space-y-1">
            <span className="text-[12px] text-[#545458]">Как часто</span>
            <select value={f.repeat} onChange={set("repeat")} className={field}>
              {REPEATS.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-[12px] text-[#545458]">{f.repeat === "once" ? "Дата" : "Первый платёж"}</span>
            <input type="date" value={f.startDate} onChange={set("startDate")} className={field} />
          </label>
          {f.repeat !== "once" && (
            <label className="block space-y-1">
              <span className="text-[12px] text-[#545458]">Последний платёж <span className="text-[#86868b]">— необязательно</span></span>
              <input type="date" value={f.endDate} onChange={set("endDate")} className={field} />
            </label>
          )}
        </div>
        {perMonth > 0 && f.repeat !== "monthly" && <p className="text-[12px] text-[#6e6e73]">≈ {rub(perMonth)} в месяц</p>}
        {f.repeat !== "once" && <p className="text-[12px] text-[#6e6e73]">Платёж повторяется в то же число; в коротком месяце — в последний день.</p>}

        <label className="block space-y-1">
          <span className="text-[12px] text-[#545458]">Заметка</span>
          <input value={f.note} onChange={set("note")} maxLength={500} className={field} placeholder="Необязательно" />
        </label>

        {error && <p role="alert" className="text-[12px] text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="h-9 px-4 rounded-xl text-[13px] text-[#333] hover:bg-black/[0.04]">Отмена</button>
          <button type="submit" disabled={busy} className="h-9 px-5 rounded-xl bg-[#111] text-white text-[13px] font-medium disabled:opacity-50">{busy ? "Сохраняем…" : "Сохранить"}</button>
        </div>
      </form>
    </div>
  );
}

// ── Разбор ИИ ────────────────────────────────────────────────────────────────

const QUESTIONS = [
  "Где можно сократить расходы?",
  "Можем ли мы нанять ещё одного менеджера?",
  "Сколько резидентов нужно, чтобы выйти в плюс?",
  "Стоит ли поднять цену членства?",
  "Что будет, если 10% резидентов не продлят?",
];

function AdvicePanel({ query }: { query: string }) {
  const [list, setList] = useState<Advice[]>([]);
  const [question, setQuestion] = useState("");
  const [current, setCurrent] = useState<Advice | null>(null);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState("");

  const loadList = useCallback(async () => {
    const r = await fetch("/api/analytics/advice");
    if (r.ok) setList(await r.json());
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { loadList(); }, [loadList]);

  // Пока ИИ думает — спрашиваем раз в 3 секунды
  useEffect(() => {
    if (current?.status !== "pending") return;
    const t = setTimeout(async () => {
      const r = await fetch(`/api/analytics/advice/${current.id}`);
      if (!r.ok) return;
      const next: Advice = await r.json();
      setCurrent(next);
      if (next.status !== "pending") loadList();
    }, 3000);
    return () => clearTimeout(t);
  }, [current, loadList]);

  const ask = async (q = question) => {
    setError("");
    const r = await fetch(`/api/analytics/advice?${query}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: q }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setError(d.error ?? "Не удалось запустить разбор"); return; }
    setCurrent({ id: d.id, status: "pending", question: q, periodFrom: "", periodTo: "", answer: "", error: "", adminName: "", createdAt: new Date().toISOString() });
    setQuestion("");
  };

  const remove = async (id: string) => {
    if (!await askConfirm("Удалить этот разбор из истории?")) return;
    await fetch(`/api/analytics/advice/${id}`, { method: "DELETE" });
    if (current?.id === id) setCurrent(null);
    loadList();
  };

  const thinking = current?.status === "pending";
  const past = list.filter(a => a.id !== current?.id && a.status === "done");

  return (
    <section className="surface p-4 sm:p-5 space-y-4 bg-gradient-to-br from-amber-50/60 to-white">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-xl bg-amber-100 flex items-center justify-center shrink-0"><Sparkles className="h-[18px] w-[18px] text-amber-600" /></div>
        <div>
          <h2 className="text-[14px] font-semibold text-[#111]">Разбор с ИИ</h2>
          <p className="text-[12px] text-[#6e6e73]">ИИ смотрит выручку, расходы, обязательства, резидентов и воронку за выбранный период и советует, что делать. В модель уходят только сводные цифры и названия статей, без контактов резидентов.</p>
        </div>
      </div>

      <form onSubmit={e => { e.preventDefault(); ask(); }} className="flex flex-col sm:flex-row gap-2">
        <input value={question} onChange={e => setQuestion(e.target.value)} disabled={thinking} maxLength={1000}
          placeholder="Вопрос — или оставьте пустым для общего разбора"
          className="h-10 flex-1 rounded-xl border border-black/10 bg-white px-3 text-[13px] outline-none focus:border-black/30" />
        <button type="submit" disabled={thinking} className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-xl bg-[#111] text-white text-[13px] font-medium disabled:opacity-50">
          {thinking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}{thinking ? "Думает…" : "Разобрать"}
        </button>
      </form>
      <div className="flex flex-wrap gap-1.5">
        {QUESTIONS.map(q => (
          <button key={q} type="button" disabled={thinking} onClick={() => ask(q)}
            className="h-7 px-2.5 rounded-full border border-black/10 bg-white/80 text-[12px] text-[#333] hover:bg-white disabled:opacity-50">{q}</button>
        ))}
      </div>
      {error && <p role="alert" className="text-[12px] text-red-600">{error}</p>}

      {current && (
        <div className="rounded-2xl border border-black/[0.06] bg-white p-4 space-y-2">
          {current.question && <p className="text-[13px] font-medium text-[#111]">«{current.question}»</p>}
          {current.status === "pending" && <p className="text-[13px] text-[#6e6e73] flex items-center gap-2"><Loader2 className="h-3.5 w-3.5 animate-spin" />Считаю и думаю — обычно до минуты</p>}
          {current.status === "error" && <p className="text-[13px] text-red-600 flex items-center gap-1.5"><AlertTriangle className="h-3.5 w-3.5" />{current.error}</p>}
          {current.status === "done" && <MiniMarkdown text={current.answer} />}
        </div>
      )}

      {past.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-medium text-[#6e6e73]">Прошлые разборы</p>
          <div className="rounded-xl border border-black/[0.06] bg-white divide-y divide-black/[0.05]">
            {past.map(a => (
              <div key={a.id}>
                <div className="flex items-center gap-2 px-3 py-2">
                  <button onClick={() => setOpenId(v => v === a.id ? "" : a.id)} className="flex-1 min-w-0 text-left">
                    <p className="text-[13px] text-[#111] truncate">{a.question || "Общий разбор"}</p>
                    <p className="text-[11px] text-[#6e6e73]">{day(a.createdAt)} · период {a.periodFrom} — {a.periodTo}{a.adminName && ` · ${a.adminName}`}</p>
                  </button>
                  <ChevronDown className={cn("h-4 w-4 text-[#86868b] transition-transform", openId === a.id && "rotate-180")} />
                  <button onClick={() => remove(a.id)} aria-label="Удалить разбор" className="h-7 w-7 rounded-lg hover:bg-red-50 flex items-center justify-center"><Trash2 className="h-3.5 w-3.5 text-[#c0392b]" /></button>
                </div>
                {openId === a.id && <div className="px-3 pb-3"><MiniMarkdown text={a.answer} /></div>}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

/** Ответ ИИ: заголовки ###, списки, **жирный** — без HTML, только текстом */
function MiniMarkdown({ text }: { text: string }) {
  const blocks = useMemo(() => {
    const out: Array<{ kind: "h" | "li" | "ol" | "p"; text: string; n?: string }> = [];
    for (const raw of text.split("\n")) {
      const line = raw.trim();
      if (!line) continue;
      const h = /^#{1,4}\s+(.*)$/.exec(line), li = /^[-*•]\s+(.*)$/.exec(line), ol = /^(\d+)[.)]\s+(.*)$/.exec(line);
      if (h) out.push({ kind: "h", text: h[1] });
      else if (li) out.push({ kind: "li", text: li[1] });
      else if (ol) out.push({ kind: "ol", text: ol[2], n: ol[1] });
      else out.push({ kind: "p", text: line });
    }
    return out;
  }, [text]);
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={i} className="font-semibold text-[#111]">{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>);
  return (
    <div className="space-y-1.5 text-[13px] leading-relaxed text-[#333]">
      {blocks.map((b, i) =>
        b.kind === "h" ? <h3 key={i} className="pt-2 first:pt-0 text-[14px] font-semibold text-[#111]">{inline(b.text)}</h3>
        : b.kind === "li" ? <p key={i} className="flex gap-2 pl-1"><span className="text-amber-600">•</span><span>{inline(b.text)}</span></p>
        : b.kind === "ol" ? <p key={i} className="flex gap-2 pl-1"><span className="text-amber-600 tabular-nums">{b.n}.</span><span>{inline(b.text)}</span></p>
        : <p key={i}>{inline(b.text)}</p>)}
    </div>
  );
}
