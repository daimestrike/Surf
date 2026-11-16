"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AlertCircle, Archive, ArrowDownLeft, ArrowLeft, ArrowRight, Check, CircleHelp, Clock3, FileText, History, Link2, Loader2, Plus, Printer, RefreshCw, Settings2, Unlink, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { ExportCheckbox, ExportToolbar, useExportSelection } from "./export-selection";
import { ResidentPicker, residentName, type PickableResident } from "@/components/admin/resident-picker";
import { PageIcon } from "@/components/admin/page-icon";

type Provider = "alfa" | "tochka" | "tbank" | "onec";
type BankProvider = Exclude<Provider, "onec">;
type InvoiceFilter = "open" | "unpaid" | "paid" | "archive" | "unlinked" | "all";
type TransactionFilter = "all" | "unmatched" | "ignored";
type Resident = PickableResident & { inn: string | null; tariffId: string | null };
type Tariff = { id: string; title: string; price: number; months: number };
type InvoiceRef = { id: string; number: string; oneCNumber: string | null; userId: string | null };
type Allocation = { id: string; invoiceId: string; transactionId: string; amountMinor: number; matchedBy: string; createdAt: string; transaction?: BankTransaction; invoice?: InvoiceRef };
type BankTransaction = { id: string; externalId: string; accountNumber: string; amountMinor: number; bookedAt: string; payerName: string; payerInn: string | null; purpose: string; matchNote: string | null; ignored: boolean; allocations: Allocation[] };
type Invoice = InvoiceRef & {
  description: string; amountMinor: number; bankPaidMinor: number; oneCPaidMinor: number | null; oneCRefundedMinor?: number;
  paidMinor: number; status: string; issuedAt: string; dueAt: string | null; archived: boolean; archiveReason: string | null;
  oneCId: string | null; oneCSyncedAt: string | null; syncError: string | null; payerName: string; payerInn: string | null;
  membershipMonths: number; autoExtendMembership: boolean; membershipAppliedAt: string | null;
  user: { id: string; firstName: string; lastName: string | null } | null; allocations: Allocation[]; discrepancy?: boolean; overdue?: boolean;
};
type Connection = { id: Provider; kind: "bank" | "accounting"; title: string; enabled: boolean; configured: boolean; configurationError: string | null; authorization: boolean; authorized: boolean; environment: string; lastSuccessAt: string | null; lastError: string | null; tokenExpiresAt: string | null; balance: { balanceMinor: number; currency: string; fetchedAt: string } | null };
type SyncRun = { id: string; provider: string; status: string; processed: number; matched: number; error: string | null; startedAt: string; finishedAt: string | null };
type Overview = {
  canManage: boolean; invoices: Invoice[]; total: number; page: number; pages: number;
  summary: { debtMinor: number; paidMinor: number; unpaid: number; paid: number; unmatched: number; discrepancies?: number };
  transactions: BankTransaction[]; transactionPage?: number; transactionPages?: number; transactionTotal?: number;
  residents: Resident[]; runs: SyncRun[]; connections: Connection[]; tariffs: Tariff[];
};
type AuditEntry = { id: string; action: string; actor: string; details: string; createdAt: string };

const selectClass = "h-9 w-full rounded-xl border border-black/10 bg-white px-3 text-[13px] text-[#111] focus:outline-none focus:ring-2 focus:ring-black/12 disabled:opacity-50";
const panelClass = "rounded-2xl border border-black/[0.07] bg-white/85 shadow-[0_2px_12px_rgba(0,0,0,0.025)]";
const filters: { id: InvoiceFilter; title: string }[] = [{ id: "open", title: "Активные" }, { id: "unpaid", title: "Не оплачены" }, { id: "paid", title: "Оплачены" }, { id: "unlinked", title: "Без резидента" }, { id: "archive", title: "Архив" }, { id: "all", title: "Все" }];
const auditTitles: Record<string, string> = { invoice_created: "Счет выставлен", resident_linked: "Резидент привязан", archive_changed: "Состояние архива изменено", payment_matched: "Поступление привязано", payment_unmatched: "Привязка поступления снята", onec_updated: "Данные обновлены из 1С", onec_exported: "Счет передан в 1С", membership_extended: "Членство продлено" };
const PROVIDER_NAMES: Record<string, string> = { alfa: "Альфа-Бизнес", tochka: "Точка", tbank: "Т-Бизнес", onec: "1С:Фреш" };
const providerName = (provider: string) => PROVIDER_NAMES[provider] ?? provider;
const signedMoney = (minor: number) => (minor < 0 ? "−" : "") + money(Math.abs(minor));
const money = (minor: number) => new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(minor / 100);
const decimal = (minor: number) => (minor / 100).toFixed(2);
const date = (value: string | null, withTime = false) => value ? new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", year: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}) }).format(new Date(value)) : "—";
const errorText = (error: unknown) => error instanceof Error ? error.message : "Не удалось выполнить действие. Повторите попытку.";
function toMinor(raw: string) {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(raw.trim().replace(/\s/g, ""));
  if (!match) throw new Error("Укажите сумму с точностью до копейки, например 15000,50.");
  const minor = Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
  if (!Number.isSafeInteger(minor) || minor <= 0 || minor > 2_000_000_000) throw new Error("Сумма должна быть больше нуля и не превышать 20 000 000 ₽.");
  return minor;
}
async function request<T>(url: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { method, cache: "no-store", signal, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof result?.error === "string" ? result.error : `Не удалось получить данные (${response.status}).`);
  if (result === null) throw new Error("Сервер вернул пустой ответ. Повторите попытку.");
  return result as T;
}
function payment(invoice: Invoice) {
  const refunded = invoice.oneCRefundedMinor || 0;
  const bankNet = Math.max(0, invoice.bankPaidMinor - refunded);
  const paid = Math.max(bankNet, invoice.oneCPaidMinor ?? 0);
  return { paid, debt: Math.max(0, invoice.amountMinor - paid), overpaid: Math.max(0, paid - invoice.amountMinor),
    status: paid === 0 ? "unpaid" : paid < invoice.amountMinor ? "partial" : paid === invoice.amountMinor ? "paid" : "overpaid",
    discrepancy: invoice.discrepancy ?? (invoice.oneCPaidMinor !== null && invoice.bankPaidMinor > 0 && bankNet !== invoice.oneCPaidMinor) };
}
function Notice({ children, kind = "error" }: { children: ReactNode; kind?: "error" | "info" | "success" }) {
  return <div role={kind === "error" ? "alert" : "status"} className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 text-[12px] leading-relaxed ${kind === "error" ? "border-red-200 bg-red-50 text-red-700" : kind === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200/80 bg-amber-50/80 text-amber-800"}`}><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><div className="min-w-0 break-words">{children}</div></div>;
}
function Status({ invoice }: { invoice: Invoice }) {
  const p = payment(invoice);
  const style = p.status === "unpaid" ? "bg-black/[0.05] text-[#4a4a4f]" : p.status === "partial" ? "bg-amber-50 text-amber-800" : p.status === "overpaid" ? "bg-blue-50 text-blue-700" : "bg-emerald-50 text-emerald-700";
  const title = { unpaid: "Не оплачен", partial: "Частично", paid: "Оплачен", overpaid: "Переплата" }[p.status];
  return <div className="flex flex-wrap gap-1.5"><span className={`rounded-md px-2 py-1 text-[11px] font-medium ${style}`}>{title}</span>{invoice.archived && <span className="rounded-md bg-black/5 px-2 py-1 text-[11px] text-[#545458]">Архив</span>}{p.discrepancy && <span className="rounded-md bg-red-50 px-2 py-1 text-[11px] text-red-700">Расхождение</span>}</div>;
}
function Empty({ children }: { children: ReactNode }) { return <div className="flex min-h-44 flex-col items-center justify-center gap-2 px-5 py-10 text-center text-[13px] text-[#545458]"><FileText className="h-7 w-7 text-[#86868b]" />{children}</div>; }
function Field({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
  return <div className="space-y-1.5"><div className="text-[12px] font-medium text-[#3f3f44]">{title}</div>{children}{hint && <p className="text-[11px] leading-relaxed text-[#636366]">{hint}</p>}</div>;
}
function Pagination({ page, pages, total, onChange, disabled = false }: { page: number; pages: number; total: number; onChange: (page: number) => void; disabled?: boolean }) {
  return <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] px-4 py-3 text-[12px] text-[#545458]"><span>Всего: {total}{pages > 1 ? ` · Страница ${page} из ${pages}` : ""}</span>{pages > 1 && <div className="flex items-center gap-2"><Button variant="outline" size="sm" disabled={disabled || page <= 1} onClick={() => onChange(page - 1)} aria-label="Предыдущая страница"><ArrowLeft className="h-3.5 w-3.5" /></Button><Button variant="outline" size="sm" disabled={disabled || page >= pages} onClick={() => onChange(page + 1)} aria-label="Следующая страница"><ArrowRight className="h-3.5 w-3.5" /></Button></div>}</div>;
}

const AUTHORIZATION_NOTICES: Record<string, string> = {
  connected: "Альфа-Банк подключен. Включите обмен и запустите первую синхронизацию.",
  "tochka-connected": "Точка подключена. Включите обмен и запустите первую синхронизацию.",
};

export function FinancePanel({ initialUserId = "", authorizationResult = "" }: { initialUserId?: string; authorizationResult?: string }) {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(AUTHORIZATION_NOTICES[authorizationResult] ?? "");
  const [tab, setTab] = useState<"invoices" | "transactions" | "connections">("invoices");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [filter, setFilter] = useState<InvoiceFilter>("open");
  const [userId, setUserId] = useState(initialUserId);
  const [page, setPage] = useState(1);
  const [transactionPage, setTransactionPage] = useState(1);
  const [transactionFilter, setTransactionFilter] = useState<TransactionFilter>("all");
  const [creating, setCreating] = useState(false);
  const [invoiceId, setInvoiceId] = useState<string | null>(null);
  const [transactionId, setTransactionId] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const inFlight = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    try {
      const query = new URLSearchParams({ filter, page: String(page), transactions: transactionFilter, transactionPage: String(transactionPage) });
      if (userId) query.set("userId", userId);
      const result = await request<Overview>(`/api/finance?${query}`, "GET", undefined, controller.signal);
      setData(result); setFetchedAt(new Date().toISOString()); setError("");
      return result;
    } catch (e) { if (!controller.signal.aborted) setError(errorText(e)); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  }, [filter, page, transactionFilter, transactionPage, userId]);
  const invoiceSelection = useExportSelection(`invoices:${userId}:${filter}`, data?.invoices ?? [], i => i.id, i => i.amountMinor);
  const transactionSelection = useExportSelection(`transactions:${userId}:${transactionFilter}`, data?.transactions ?? [], t => t.id, t => t.amountMinor);
  const exportFinance = async (selectedOnly: boolean) => {
    const selection = tab === "invoices" ? invoiceSelection : transactionSelection;
    setExporting(true); setExportError("");
    try {
      const response = await fetch("/api/finance/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: tab, userId: userId || undefined, filter, transactions: transactionFilter, ...(selectedOnly ? { ids: selection.ids } : {}) }) });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "Не удалось выгрузить Excel");
      const url = URL.createObjectURL(await response.blob()), link = document.createElement("a");
      link.href = url; link.download = `${tab === "invoices" ? "счета" : "банковские_поступления"}_${selectedOnly ? "выбранные" : "все"}.xlsx`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setExportError(errorText(e)); } finally { setExporting(false); }
  };
  useEffect(() => { const timer = setTimeout(() => { void load(); }, 0); return () => { clearTimeout(timer); inFlight.current?.abort(); }; }, [load]);
  useEffect(() => { const timer = setInterval(() => { void load(); }, 60_000); return () => clearInterval(timer); }, [load]);
  const changed = () => { void load(); };
  async function action(key: string, path: string, method: string, body?: unknown) {
    setBusy(key); setError(""); setNotice("");
    try {
      const result = await request<{ results?: { provider: string; status: string; processed?: number; error?: string; balanceError?: string }[] }>(path, method, body);
      if (result.results) {
        const failures = result.results.filter(r => r.status === "error");
        if (failures.length) setError(failures.map(r => `${providerName(r.provider)}: ${r.error}`).join(". "));
        else setNotice(result.results.map(r => `${providerName(r.provider)}: ${r.status === "disabled" ? "обмен выключен" : `обновлено записей — ${r.processed ?? 0}`}${r.balanceError ? ` (остаток не обновлен: ${r.balanceError})` : ""}`).join(". "));
      }
      await load();
      // Preserve sync failures when the overview refresh succeeds.
      if (result.results?.some(r => r.status === "error")) setError(result.results.filter(r => r.status === "error").map(r => `${providerName(r.provider)}: ${r.error}`).join(". "));
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(""); }
  }
  async function authorize(provider: BankProvider) {
    setBusy("authorize"); setError("");
    try { const result = await request<{ url: string }>(`/api/finance/${provider}/authorize`, "POST"); window.location.assign(result.url); }
    catch (e) { setError(errorText(e)); setBusy(""); }
  }

  return <div className="mx-auto max-w-[1500px] space-y-5 pb-8">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><div className="flex items-center gap-2.5"><PageIcon /><h1 className="page-title">Счета и оплаты</h1></div><p className="mt-1 text-[13px] text-[#545458]">Резиденты, поступления из банков и бухгалтерский учет в 1С:Фреш</p></div>
      <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={loading || !!busy} onClick={() => { setLoading(true); void load(); }}><RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />Обновить</Button>{data?.canManage && <Button onClick={() => setCreating(true)} disabled={loading}><Plus className="h-4 w-4" />Выставить счет</Button>}</div>
    </div>
    {authorizationResult.endsWith("error") && <Notice>Авторизация {authorizationResult.startsWith("tochka") ? "Точки" : "Альфа-Банка"} не завершена. Повторите подключение в разделе «Подключения».</Notice>}
    {error && <Notice>{error}</Notice>}{notice && <Notice kind="success">{notice}</Notice>}
    {data && !data.canManage && <Notice kind="info">Просмотр финансов доступен. Выставление счетов, распределение поступлений и управление обменом доступны главному администратору.</Notice>}
    {data && <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {[{ label: "Остаток к оплате", value: money(data.summary.debtMinor), hint: `Счетов с долгом: ${data.summary.unpaid}`, icon: Wallet }, { label: "Учтено оплат", value: money(data.summary.paidMinor), hint: `Оплаченных счетов: ${data.summary.paid}`, icon: Check }, { label: "Поступления без привязки", value: String(data.summary.unmatched), hint: "По всем резидентам", icon: Link2 }, { label: "Расхождения", value: String(data.summary.discrepancies ?? data.invoices.filter(i => payment(i).discrepancy).length), hint: "Банк и 1С требуют сверки", icon: AlertCircle }].map(card => <div key={card.label} className={`${panelClass} p-4`}><div className="flex items-center justify-between gap-2 text-[12px] text-[#545458]"><span>{card.label}</span><card.icon className="h-4 w-4 shrink-0 text-[#6e6e73]" /></div><p className="mt-3 break-words text-[22px] font-semibold leading-tight tracking-[-0.035em] sm:text-[28px]">{card.value}</p><p className="mt-2 text-[11px] text-[#636366]">{card.hint}</p></div>)}
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex flex-wrap gap-1 rounded-xl bg-black/[0.04] p-1" role="group" aria-label="Раздел финансов">{([{ id: "invoices", name: "Счета", icon: FileText }, { id: "transactions", name: "Поступления", icon: ArrowDownLeft }, { id: "connections", name: "Подключения", icon: Settings2 }] as const).map(item => <button key={item.id} aria-pressed={tab === item.id} onClick={() => setTab(item.id)} className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[12px] font-medium transition-colors ${tab === item.id ? "bg-white text-[#111] shadow-sm" : "text-[#545458] hover:text-[#111]"}`}><item.icon className="h-3.5 w-3.5" />{item.name}</button>)}</div><p className="text-[11px] text-[#6e6e73]">{fetchedAt ? `Обновлено ${date(fetchedAt, true)} · МСК` : "Загрузка данных…"}</p></div>
    {tab !== "connections" && <div className="flex flex-wrap items-center gap-3"><div className="w-full sm:w-80"><ResidentPicker residents={data?.residents ?? []} value={userId} onChange={id => { setUserId(id); setPage(1); setTransactionPage(1); setLoading(true); }} placeholder="Все резиденты · поиск по имени" /></div>{userId && <Button variant="ghost" size="sm" onClick={() => { setUserId(""); setPage(1); setTransactionPage(1); setLoading(true); }}>Показать всех</Button>}{tab === "invoices" && <div className="flex flex-wrap gap-1.5">{filters.map(f => <button key={f.id} onClick={() => { if (filter === f.id && page === 1) return; setFilter(f.id); if (f.id === "unlinked") { setUserId(""); setTransactionPage(1); } setPage(1); setLoading(true); }} aria-pressed={filter === f.id} className={`rounded-lg border px-2.5 py-1.5 text-[12px] ${filter === f.id ? "border-black/15 bg-[#111] text-white" : "border-black/[0.08] bg-white/80 text-[#4a4a4f] hover:bg-white"}`}>{f.title}</button>)}</div>}{tab === "transactions" && <select className={`${selectClass} sm:max-w-60`} aria-label="Фильтр поступлений" value={transactionFilter} onChange={e => { setTransactionFilter(e.target.value as TransactionFilter); setTransactionPage(1); setLoading(true); }}><option value="all">Все поступления</option><option value="unmatched">Без привязки</option><option value="ignored">Не относятся к резидентам</option></select>}</div>}
    {data && tab !== "connections" && (() => {
      const selected = tab === "invoices" ? invoiceSelection : transactionSelection;
      return <div><ExportToolbar count={selected.count} amount={money(selected.amount)} total={tab === "invoices" ? data.total : data.transactionTotal ?? data.transactions.length} onSelected={() => exportFinance(true)} onAll={() => exportFinance(false)} onClear={selected.clear} busy={exporting || loading} />
        <p className="text-[11px] text-[#636366]">Галочки выбирают записи для Excel. Выбор сохраняется при смене страницы. «Весь список» выгружает все страницы с текущими фильтрами.</p>
        {exportError && <p role="alert" className="text-[12px] text-red-600 mt-2">{exportError}</p>}
      </div>;
    })()}
    {loading && !data ? <div className={`${panelClass} flex items-center justify-center gap-2 p-12 text-[13px] text-[#636366]`}><Loader2 className="h-5 w-5 animate-spin" />Загружаем счета и поступления…</div> : !data ? <div className={panelClass}><Empty>Данные не загружены. Нажмите «Обновить».</Empty></div> : tab === "invoices" ? <div className={`${panelClass} overflow-hidden`} aria-busy={loading}>
      <label className="inline-flex items-center gap-2 px-4 py-3 text-[12px]"><ExportCheckbox checked={invoiceSelection.all} mixed={invoiceSelection.some} onChange={invoiceSelection.togglePage} disabled={loading} label="Выбрать все счета на странице" />Выбрать все на странице</label>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] px-4 py-3"><span className="text-[13px] font-medium">{filters.find(f => f.id === filter)?.title} счета</span><span className="text-[11px] text-[#636366]">Оплаты банка и 1С отражают одни поступления и не складываются</span></div>
      {loading ? <div className="flex items-center justify-center gap-2 p-10 text-[13px] text-[#636366]"><Loader2 className="h-4 w-4 animate-spin" />Обновляем список…</div> : data.invoices.length === 0 ? <Empty>{filter === "archive" ? "В архиве пока нет счетов" : "По выбранным условиям счетов нет"}{data.canManage && <Button variant="outline" size="sm" onClick={() => setCreating(true)}>Выставить счет</Button>}</Empty> : <div className="divide-y divide-black/[0.05]">{data.invoices.map(invoice => {
        const p = payment(invoice);
        return <div key={invoice.id} className="grid grid-cols-1 gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(210px,1fr)_160px_150px_170px_auto]">
          <div className="min-w-0"><div className="mb-2"><ExportCheckbox checked={invoiceSelection.has(invoice)} onChange={() => invoiceSelection.toggle(invoice)} label={`Выбрать счёт ${invoice.oneCNumber || invoice.number}`} /></div><button className="text-left text-[13px] font-semibold hover:underline" onClick={() => setInvoiceId(invoice.id)}>№ {invoice.oneCNumber || invoice.number}</button><p className="mt-1 truncate text-[12px] text-[#4a4a4f]" title={invoice.description}>{invoice.description}</p><p className="mt-1 text-[11px] text-[#636366]">{invoice.user ? residentName(invoice.user) : <span className="text-amber-700">Резидент не привязан</span>} · {date(invoice.issuedAt)}</p>{invoice.syncError && <p className="mt-1 text-[11px] text-red-700">Ошибка обмена: {invoice.syncError}</p>}</div>
          <div><p className="text-[15px] font-semibold">{money(invoice.amountMinor)}</p><p className={`mt-1 text-[11px] ${p.debt ? "text-amber-800" : "text-emerald-700"}`}>{p.debt ? `Осталось ${money(p.debt)}` : p.overpaid ? `Переплата ${money(p.overpaid)}` : "Оплачен полностью"}</p>{invoice.dueAt && <p className={`mt-1 text-[11px] ${invoice.overdue ? "text-red-700" : "text-[#6e6e73]"}`}>{invoice.overdue ? "Просрочен · " : "Оплатить до "}{date(invoice.dueAt)}</p>}</div>
          <div className="space-y-1 text-[11px] text-[#545458]"><p>Банк: <span className="text-[#333]">{money(invoice.bankPaidMinor)}</span></p><p>1С: <span className="text-[#333]">{invoice.oneCPaidMinor === null ? "не сверено" : money(invoice.oneCPaidMinor)}</span></p>{!!invoice.oneCRefundedMinor && <p className="text-amber-800">Возврат: {money(invoice.oneCRefundedMinor)}</p>}</div>
          <div><Status invoice={invoice} /><p className="mt-1.5 text-[10px] text-[#6e6e73]">{invoice.oneCId ? `Сверено с 1С ${date(invoice.oneCSyncedAt, true)}` : invoice.archived ? "Локальный счет" : "Ожидает передачи в 1С"}</p></div>
          <div className="flex items-start gap-1"><a href={`/api/finance/invoices/${invoice.id}/print`} target="_blank" rel="noopener noreferrer" title="Открыть счет для печати" aria-label={`Печать счета ${invoice.oneCNumber || invoice.number}`} className="flex h-8 w-8 items-center justify-center rounded-lg border border-black/10 bg-white text-[#4a4a4f] hover:bg-black/5"><Printer className="h-3.5 w-3.5" /></a><Button variant="ghost" size="sm" onClick={() => setInvoiceId(invoice.id)}>Подробнее</Button></div>
        </div>;
      })}</div>}
      <Pagination page={data.page} pages={data.pages} total={data.total} onChange={p => { setPage(p); setLoading(true); }} disabled={loading} />
      {filter === "archive" && <p className="border-t border-black/[0.05] px-4 py-3 text-[11px] text-[#636366]">Архив сохраняет счет, оплаты и историю. Архив счетов из 1С обновляется при синхронизации.</p>}
    </div> : tab === "transactions" ? <div className={`${panelClass} overflow-hidden`} aria-busy={loading}>
      <div className="border-b border-black/[0.06] px-4 py-3"><label className="inline-flex items-center gap-2 mb-2 text-[12px]"><ExportCheckbox checked={transactionSelection.all} mixed={transactionSelection.some} onChange={transactionSelection.togglePage} disabled={loading} label="Выбрать все поступления на странице" />Выбрать все на странице</label><p className="text-[13px] font-medium">Поступления на расчетный счет</p><p className="mt-1 text-[11px] text-[#636366]">Одно поступление можно распределить на несколько счетов одного резидента. Сумма распределения ограничена поступлением.</p>{userId && <p className="mt-1 text-[11px] text-amber-800">Показаны поступления, уже связанные с выбранным резидентом. Для поиска нового платежа выберите всех резидентов.</p>}</div>
      {loading ? <div className="flex items-center justify-center gap-2 p-10 text-[13px] text-[#636366]"><Loader2 className="h-4 w-4 animate-spin" />Обновляем поступления…</div> : !data.transactions.length ? <Empty>Поступлений по выбранным условиям пока нет</Empty> : <div className="divide-y divide-black/[0.05]">{data.transactions.map(transaction => {
        const allocated = transaction.allocations.reduce((sum, a) => sum + a.amountMinor, 0), remaining = transaction.amountMinor - allocated;
        return <div key={transaction.id} className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_170px_auto]"><div className="min-w-0"><div className="mb-2"><ExportCheckbox checked={transactionSelection.has(transaction)} onChange={() => transactionSelection.toggle(transaction)} label={`Выбрать поступление ${transaction.externalId}`} /></div><p className="text-[13px] font-medium">{transaction.payerName || "Плательщик не указан"}</p><p className="mt-1 text-[11px] text-[#636366]">{date(transaction.bookedAt)}{transaction.payerInn ? ` · ИНН ${transaction.payerInn}` : ""}</p><p className="mt-2 break-words text-[12px] leading-relaxed text-[#4a4a4f]">{transaction.purpose || "Назначение платежа не указано"}</p>{transaction.allocations.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{transaction.allocations.map(a => <button key={a.id} onClick={() => setInvoiceId(a.invoiceId)} className="rounded-md bg-emerald-50 px-2 py-1 text-[10px] text-emerald-800 hover:bg-emerald-100">№ {a.invoice?.oneCNumber || a.invoice?.number || "счет"} · {money(a.amountMinor)}</button>)}</div>}{remaining > 0 && transaction.matchNote && !transaction.ignored && <p className="mt-1.5 text-[11px] text-amber-800">{transaction.matchNote}</p>}</div><div><p className="text-[16px] font-semibold">{money(transaction.amountMinor)}</p><p className={`mt-1 text-[11px] ${transaction.ignored ? "text-[#6e6e73]" : remaining > 0 ? "text-amber-800" : "text-emerald-700"}`}>{transaction.ignored ? "Не относится к резидентам" : remaining > 0 ? `Не распределено ${money(remaining)}` : "Распределено полностью"}</p></div><Button variant="outline" size="sm" className="self-start" onClick={() => setTransactionId(transaction.id)}><Link2 className="h-3 w-3" />{data.canManage ? "Распределить" : "Подробнее"}</Button></div>;
      })}</div>}
      <Pagination page={data.transactionPage ?? transactionPage} pages={data.transactionPages ?? 1} total={data.transactionTotal ?? data.transactions.length} onChange={p => { setTransactionPage(p); setLoading(true); }} disabled={loading} />
    </div> : <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">{data.connections.map(connection => <ConnectionCard key={connection.id} connection={connection} canManage={data.canManage} busy={!!busy} onAuthorize={() => authorize(connection.id as BankProvider)} onToggle={() => action(`toggle:${connection.id}`, "/api/finance/connections", "PATCH", { provider: connection.id, enabled: !connection.enabled })} onSync={() => action(`sync:${connection.id}`, "/api/finance/sync", "POST", { provider: connection.id })} />)}</div>
      {data.canManage && <BankRange busy={!!busy} banks={data.connections.filter(c => c.kind === "bank" && c.enabled)} onSync={(provider, from, until) => action("sync:range", "/api/finance/sync", "POST", { provider, from, until })} />}
      <div className={`${panelClass} overflow-hidden`}><div className="flex items-center gap-2 border-b border-black/[0.06] px-4 py-3 text-[13px] font-medium"><History className="h-4 w-4 text-[#636366]" />Последние обмены</div>{!data.runs.length ? <Empty>Синхронизация еще не запускалась</Empty> : <div className="divide-y divide-black/[0.05]">{data.runs.map(run => <div key={run.id} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 text-[12px]"><div><p className="font-medium">{providerName(run.provider)} <span className="ml-1 font-normal text-[#636366]">{date(run.startedAt, true)}</span></p>{run.error && <p className="mt-1 break-words text-red-700">{run.error}</p>}</div><div className="text-right"><span className={run.status === "success" ? "text-emerald-700" : run.status === "error" ? "text-red-700" : "text-amber-700"}>{run.status === "success" ? "Успешно" : run.status === "error" ? "Ошибка" : "Выполняется"}</span><p className="mt-1 text-[11px] text-[#636366]">Обработано {run.processed} · Привязано {run.matched}</p></div></div>)}</div>}</div>
    </div>}
    {busy && <p role="status" className="flex items-center gap-2 text-[12px] text-[#545458]"><Loader2 className="h-3.5 w-3.5 animate-spin" />{busy.startsWith("sync") ? "Выполняется обмен. Большая выписка может загружаться несколько минут…" : "Сохраняем настройки…"}</p>}
    {data && creating && <CreateInvoice residents={data.residents} tariffs={data.tariffs} initialUserId={userId} onClose={() => setCreating(false)} onCreated={id => { setCreating(false); setInvoiceId(id); changed(); }} />}
    {data && invoiceId && <InvoiceDetails id={invoiceId} residents={data.residents} canManage={data.canManage} onClose={() => setInvoiceId(null)} onChanged={changed} onTransaction={id => { setInvoiceId(null); setTransactionId(id); }} />}
    {data && transactionId && <TransactionDetails id={transactionId} residents={data.residents} canManage={data.canManage} onClose={() => setTransactionId(null)} onChanged={changed} />}
  </div>;
}

function CreateInvoice({ residents, tariffs, initialUserId, onClose, onCreated }: { residents: Resident[]; tariffs: Tariff[]; initialUserId: string; onClose: () => void; onCreated: (id: string) => void }) {
  const [userId, setUserId] = useState(initialUserId), [tariffId, setTariffId] = useState("");
  const [description, setDescription] = useState(""), [amount, setAmount] = useState(""), [dueDate, setDueDate] = useState("");
  const [autoExtend, setAutoExtend] = useState(false), [months, setMonths] = useState(1);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const resident = residents.find(r => r.id === userId);
  function chooseTariff(id: string) { setTariffId(id); const tariff = tariffs.find(t => t.id === id); if (tariff) { setAmount(String(tariff.price)); setDescription(`Членство в клубе · ${tariff.title}`); setMonths(tariff.months); } }
  async function submit(event: FormEvent) {
    event.preventDefault(); setError("");
    try {
      if (!userId) throw new Error("Выберите резидента.");
      toMinor(amount);
      if (!description.trim()) throw new Error("Укажите назначение счета.");
      setBusy(true);
      const invoice = await request<{ id: string }>("/api/finance/invoices", "POST", { userId, description: description.trim(), amount, ...(dueDate ? { dueDate } : {}), ...(tariffId ? { tariffId } : {}), membershipMonths: autoExtend ? months : 0, autoExtendMembership: autoExtend });
      onCreated(invoice.id);
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  return <Modal open onClose={() => { if (!busy) onClose(); }} title="Выставить счет"><form onSubmit={submit} className="space-y-4">
    <Field title="Резидент"><ResidentPicker residents={residents} value={userId} onChange={id => { setUserId(id); }} autoFocus /></Field>
    {resident && <p className="text-[11px] text-[#636366]">ИНН плательщика: {resident.inn || "не указан — заполните в карточке резидента для обмена с 1С"}</p>}
    <Field title="Тариф"><select aria-label="Тариф счета" className={selectClass} value={tariffId} onChange={e => chooseTariff(e.target.value)} disabled={busy}><option value="">Свободная сумма</option>{tariffs.map(t => <option key={t.id} value={t.id}>{t.title} · {money(Math.round(t.price * 100))}</option>)}</select></Field>
    <Field title="Назначение счета"><Input aria-label="Назначение счета" value={description} onChange={e => setDescription(e.target.value)} placeholder="Членство в клубе за октябрь" maxLength={1000} required disabled={busy} /></Field>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><Field title="Сумма, ₽"><Input aria-label="Сумма счета в рублях" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} placeholder="15000,00" required disabled={busy} /></Field><Field title="Оплатить до"><Input aria-label="Срок оплаты счета" type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} disabled={busy} /></Field></div>
    <div className="rounded-xl border border-black/[0.08] bg-black/[0.02] p-3"><label className="flex items-start gap-2 text-[12px] font-medium"><input type="checkbox" checked={autoExtend} disabled={busy} onChange={e => setAutoExtend(e.target.checked)} className="mt-0.5 accent-black" />Продлить членство после полной оплаты</label><p className="ml-5 mt-1 text-[11px] leading-relaxed text-[#636366]">Продление применяется один раз после полной оплаты без расхождений банка и 1С.</p>{autoExtend && <div className="mt-3"><Field title="Количество месяцев"><Input aria-label="Срок продления членства в месяцах" type="number" min={1} max={60} step={1} value={months} onChange={e => setMonths(Number(e.target.value))} required disabled={busy} /></Field></div>}</div>
    <Notice kind="info">Счет сохранится в системе и будет передан в 1С при следующем обмене. Для печати используются реквизиты продавца из настроек сервера.</Notice>
    {error && <Notice>{error}</Notice>}<div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onClose} disabled={busy}>Отмена</Button><Button type="submit" disabled={busy || !userId}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}Выставить счет</Button></div>
  </form></Modal>;
}

function InvoiceDetails({ id, residents, canManage, onClose, onChanged, onTransaction }: { id: string; residents: Resident[]; canManage: boolean; onClose: () => void; onChanged: () => void; onTransaction: (id: string) => void }) {
  const [data, setData] = useState<{ invoice: Invoice; history: AuditEntry[] } | null>(null), [error, setError] = useState("");
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true), [residentId, setResidentId] = useState("");
  const load = useCallback(async () => {
    const result = await request<{ invoice: Invoice; history: AuditEntry[] }>(`/api/finance/invoices/${id}`);
    setData(result); setResidentId(result.invoice.userId || ""); return result;
  }, [id]);
  useEffect(() => { let active = true; request<{ invoice: Invoice; history: AuditEntry[] }>(`/api/finance/invoices/${id}`).then(result => { if (active) { setData(result); setResidentId(result.invoice.userId || ""); } }).catch(e => { if (active) setError(errorText(e)); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, [id]);
  async function update(body: unknown) { setBusy(true); setError(""); try { await request(`/api/finance/invoices/${id}`, "PATCH", body); await load(); onChanged(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } }
  const invoice = data?.invoice, p = invoice ? payment(invoice) : null;
  return <Modal open onClose={() => { if (!busy) onClose(); }} width="lg" title={invoice ? `Счет № ${invoice.oneCNumber || invoice.number}` : "Счет"}>
    {loading && <div className="flex items-center gap-2 py-6 text-[13px] text-[#636366]"><Loader2 className="h-4 w-4 animate-spin" />Загружаем счет…</div>}{error && <Notice>{error}</Notice>}
    {invoice && p && <div className="space-y-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><Status invoice={invoice} /><p className="mt-2 text-[13px] text-[#3f3f44]">{invoice.description}</p><p className="mt-1 text-[11px] text-[#636366]">Выставлен {date(invoice.issuedAt)}{invoice.dueAt ? ` · Оплатить до ${date(invoice.dueAt)}` : ""}</p></div><a href={`/api/finance/invoices/${invoice.id}/print`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-xl border border-black/10 bg-white px-3 py-2 text-[12px] hover:bg-black/5"><Printer className="h-3.5 w-3.5" />Печать / PDF</a></div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[{ title: "Сумма счета", value: money(invoice.amountMinor) }, { title: "Учтено оплат", value: money(p.paid) }, { title: "Остаток", value: money(p.debt) }, { title: "Переплата", value: money(p.overpaid) }].map(item => <div key={item.title} className="rounded-xl bg-black/[0.035] p-3"><p className="text-[10px] text-[#636366]">{item.title}</p><p className="mt-1 text-[16px] font-semibold">{item.value}</p></div>)}</div>
      <div className="grid gap-3 sm:grid-cols-2"><div className="rounded-xl border border-black/[0.08] p-3"><p className="text-[12px] font-medium">Альфа-Бизнес</p><p className="mt-2 text-[18px] font-semibold">{money(invoice.bankPaidMinor)}</p><p className="mt-1 text-[11px] text-[#636366]">Привязанные банковские поступления</p></div><div className="rounded-xl border border-black/[0.08] p-3"><p className="text-[12px] font-medium">1С:Фреш</p><p className="mt-2 text-[18px] font-semibold">{invoice.oneCPaidMinor === null ? "Еще не сверено" : money(invoice.oneCPaidMinor)}</p>{!!invoice.oneCRefundedMinor && <p className="mt-1 text-[11px] text-amber-800">Возвраты: {money(invoice.oneCRefundedMinor)}</p>}<p className="mt-1 text-[11px] text-[#636366]">Последняя сверка: {date(invoice.oneCSyncedAt, true)}</p></div></div>
      {p.discrepancy && <Notice kind="info">В банке и 1С разные суммы оплат. Проверьте распределение поступлений и платежные документы 1С. Обе суммы показаны отдельно; автоматическое продление членства при расхождении приостановлено.</Notice>}
      {invoice.syncError && <Notice>Обмен с 1С: {invoice.syncError}</Notice>}
      <div><p className="mb-2 text-[12px] font-medium text-[#3f3f44]">Резидент и плательщик</p><p className="text-[13px]">{invoice.user ? residentName(invoice.user) : "Резидент не привязан"}</p><p className="mt-1 text-[11px] text-[#636366]">{invoice.payerName}{invoice.payerInn ? ` · ИНН ${invoice.payerInn}` : " · ИНН не указан"}</p>{canManage && (!invoice.userId || (!invoice.allocations.length && !invoice.membershipAppliedAt)) && <div className="mt-3 flex flex-wrap items-center gap-2"><div className="min-w-0 flex-1"><ResidentPicker residents={residents} value={residentId} onChange={setResidentId} /></div><Button size="sm" variant="outline" disabled={busy || !residentId || residentId === invoice.userId} onClick={() => update({ userId: residentId })}>Привязать резидента</Button></div>}</div>
      <div><p className="mb-2 text-[12px] font-medium text-[#3f3f44]">Банковские поступления</p>{!invoice.allocations.length ? <p className="text-[12px] text-[#6e6e73]">Поступления из банка пока не привязаны. Распределите их в разделе «Поступления».</p> : <div className="space-y-2">{invoice.allocations.map(allocation => <div key={allocation.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/[0.07] p-3"><div><p className="text-[12px] font-medium">{allocation.transaction?.payerName || "Поступление"}</p><p className="mt-1 text-[11px] text-[#636366]">{date(allocation.transaction?.bookedAt || null)} · {money(allocation.amountMinor)}</p></div><Button size="sm" variant="outline" onClick={() => onTransaction(allocation.transactionId)}><Link2 className="h-3 w-3" />{canManage ? "Изменить привязку" : "Подробнее"}</Button></div>)}</div>}</div>
      {invoice.autoExtendMembership && <Notice kind={invoice.membershipAppliedAt ? "success" : "info"}>{invoice.membershipAppliedAt ? `Членство продлено на ${invoice.membershipMonths} мес. ${date(invoice.membershipAppliedAt, true)}. Снятие привязки платежа не отменяет это продление — срок корректируется в карточке резидента.` : `После полной оплаты без расхождений членство продлится на ${invoice.membershipMonths} мес.`}</Notice>}
      <div className="rounded-xl border border-black/[0.08] p-3"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="flex items-center gap-1.5 text-[12px] font-medium"><Archive className="h-3.5 w-3.5" />{invoice.archived ? "Счет в архиве" : "Активный счет"}</p><p className="mt-1 text-[11px] text-[#636366]">{invoice.archiveReason || (invoice.oneCId ? "Архив управляется в 1С и обновляется при обмене" : "Архив сохраняет платежи и историю счета")}</p></div>{canManage && !invoice.oneCId && <Button size="sm" variant="outline" disabled={busy} onClick={() => update({ archived: !invoice.archived })}>{invoice.archived ? "Восстановить" : "В архив"}</Button>}</div></div>
      <div><p className="mb-3 flex items-center gap-1.5 text-[12px] font-medium"><History className="h-3.5 w-3.5" />История счета</p>{!data.history.length ? <p className="text-[12px] text-[#6e6e73]">Записей пока нет</p> : <div className="space-y-3 border-l border-black/10 pl-4">{data.history.map(entry => <div key={entry.id}><p className="text-[12px] font-medium">{auditTitles[entry.action] || "Изменение счета"}</p><p className="mt-0.5 text-[10px] text-[#6e6e73]">{date(entry.createdAt, true)} · {entry.actor === "1c" ? "1С" : entry.actor === "integration" || entry.actor.startsWith("auto:") ? "Автоматически" : entry.actor}</p><AuditDetails entry={entry} /></div>)}</div>}</div>
    </div>}
  </Modal>;
}
function AuditDetails({ entry }: { entry: AuditEntry }) {
  let details: Record<string, unknown>;
  try { details = JSON.parse(entry.details); } catch { return null; }
  if (!details || typeof details !== "object") return null;
  const values: string[] = [];
  if (typeof details.amountMinor === "number") values.push(`Сумма ${money(details.amountMinor)}`);
  if (typeof details.paidMinor === "number") values.push(`Оплачено в 1С ${money(details.paidMinor)}`);
  if (typeof details.refundedMinor === "number" && details.refundedMinor) values.push(`Возврат ${money(details.refundedMinor)}`);
  if (typeof details.archived === "boolean") values.push(details.archived ? "Перенесен в архив" : "Активный счет");
  if (typeof details.archiveReason === "string" && details.archiveReason) values.push(details.archiveReason);
  if (typeof details.months === "number") values.push(`На ${details.months} мес.`);
  if (typeof details.until === "string") values.push(`До ${date(details.until)}`);
  return values.length ? <p className="mt-1 text-[11px] text-[#545458]">{values.join(" · ")}</p> : null;
}

function TransactionDetails({ id, residents, canManage, onClose, onChanged }: { id: string; residents: Resident[]; canManage: boolean; onClose: () => void; onChanged: () => void }) {
  const [transaction, setTransaction] = useState<BankTransaction | null>(null), [loading, setLoading] = useState(true);
  const [residentId, setResidentId] = useState(""), [invoiceId, setInvoiceId] = useState(""), [amount, setAmount] = useState("");
  const [candidateData, setCandidateData] = useState<Overview | null>(null), [candidatePage, setCandidatePage] = useState(1), [candidatesLoading, setCandidatesLoading] = useState(false);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [candidateRevision, setCandidateRevision] = useState(0);
  const load = useCallback(async () => {
    const result = await request<{ transaction: BankTransaction }>(`/api/finance/transactions/${id}`);
    setTransaction(result.transaction);
    return result.transaction;
  }, [id]);
  useEffect(() => { let active = true; request<{ transaction: BankTransaction }>(`/api/finance/transactions/${id}`).then(({ transaction: result }) => { if (!active) return; setTransaction(result); setResidentId(result.allocations.find(a => a.invoice?.userId)?.invoice?.userId || ""); setCandidatesLoading(canManage && result.allocations.some(a => a.invoice?.userId)); setAmount(decimal(result.amountMinor - result.allocations.reduce((s, a) => s + a.amountMinor, 0))); }).catch(e => { if (active) setError(errorText(e)); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, [id, canManage]);
  useEffect(() => {
    if (!residentId || !canManage) return;
    const controller = new AbortController();
    request<Overview>(`/api/finance?${new URLSearchParams({ userId: residentId, filter: "all", page: String(candidatePage) })}`, "GET", undefined, controller.signal).then(result => { setCandidateData(result); }).catch(e => { if (!controller.signal.aborted) setError(errorText(e)); }).finally(() => { if (!controller.signal.aborted) setCandidatesLoading(false); });
    return () => controller.abort();
  }, [residentId, candidatePage, canManage, candidateRevision]);
  const allocations = transaction?.allocations || [], allocated = allocations.reduce((s, a) => s + a.amountMinor, 0);
  const lockedResident = allocations.find(a => a.invoice?.userId)?.invoice?.userId || "";
  const selectedAllocation = allocations.find(a => a.invoiceId === invoiceId);
  const available = transaction ? transaction.amountMinor - allocated + (selectedAllocation?.amountMinor || 0) : 0;
  function chooseInvoice(id: string) {
    setInvoiceId(id);
    const existing = allocations.find(a => a.invoiceId === id);
    const invoice = candidateData?.invoices.find(i => i.id === id);
    const remaining = transaction ? transaction.amountMinor - allocated : 0;
    setAmount(decimal(existing?.amountMinor || (invoice ? Math.min(remaining, payment(invoice).debt || remaining) : remaining)));
  }
  async function mutate(method: string, body: unknown) {
    setBusy(true); setError("");
    try { await request(`/api/finance/transactions/${id}`, method, body); const current = await load(); onChanged(); setCandidateRevision(v => v + 1); setInvoiceId(""); setAmount(decimal(current.amountMinor - current.allocations.reduce((s, a) => s + a.amountMinor, 0))); if (!current.allocations.length) { setResidentId(""); setCandidateData(null); } }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  async function allocate(event: FormEvent) { event.preventDefault(); try { if (!invoiceId) throw new Error("Выберите счет."); const amountMinor = toMinor(amount); if (amountMinor > available) throw new Error(`На этот счет можно распределить не больше ${money(available)}.`); await mutate("PATCH", { invoiceId, amountMinor }); } catch (e) { setError(errorText(e)); } }
  return <Modal open onClose={() => { if (!busy) onClose(); }} title="Распределение поступления" width="lg">
    {loading && <div className="flex items-center gap-2 py-6 text-[13px] text-[#636366]"><Loader2 className="h-4 w-4 animate-spin" />Загружаем поступление…</div>}{error && <Notice>{error}</Notice>}
    {transaction && <div className="space-y-5"><div><div className="flex flex-wrap justify-between gap-2"><p className="text-[14px] font-semibold">{transaction.payerName}</p><p className="text-[22px] font-semibold tracking-[-0.03em]">{money(transaction.amountMinor)}</p></div><p className="mt-1 text-[11px] text-[#636366]">{date(transaction.bookedAt)}{transaction.payerInn ? ` · ИНН ${transaction.payerInn}` : ""} · Счет ••••{transaction.accountNumber.slice(-4)}</p><p className="mt-3 break-words rounded-xl bg-black/[0.03] p-3 text-[12px] leading-relaxed text-[#3f3f44]">{transaction.purpose || "Назначение платежа не указано"}</p></div>
      <div className="grid grid-cols-2 gap-3"><div className="rounded-xl border border-black/[0.08] p-3"><p className="text-[11px] text-[#636366]">Распределено</p><p className="mt-1 text-[18px] font-semibold">{money(allocated)}</p></div><div className="rounded-xl border border-black/[0.08] p-3"><p className="text-[11px] text-[#636366]">Осталось распределить</p><p className="mt-1 text-[18px] font-semibold">{money(transaction.amountMinor - allocated)}</p></div></div>
      <div><p className="mb-2 text-[12px] font-medium">Привязанные счета</p>{!allocations.length ? <p className="text-[12px] text-[#6e6e73]">Привязок пока нет</p> : <div className="space-y-2">{allocations.map(a => <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/[0.08] p-3"><div><p className="text-[12px] font-medium">№ {a.invoice?.oneCNumber || a.invoice?.number || "счет"} · {money(a.amountMinor)}</p><p className="mt-1 text-[11px] text-[#636366]">{residents.find(r => r.id === a.invoice?.userId) ? residentName(residents.find(r => r.id === a.invoice?.userId)!) : "Резидент"}</p></div>{canManage && <Button size="sm" variant="ghost" disabled={busy} onClick={() => mutate("DELETE", { invoiceId: a.invoiceId })}><Unlink className="h-3 w-3" />Снять привязку</Button>}</div>)}</div>}</div>
      {transaction.ignored ? <Notice kind="info">Поступление отмечено как не относящееся к резидентам. {canManage && <button type="button" className="underline" disabled={busy} onClick={() => mutate("PATCH", { ignored: false })}>Вернуть к распределению</button>}</Notice> : canManage && <form onSubmit={allocate} className="space-y-3 rounded-xl border border-black/[0.08] p-4"><p className="text-[13px] font-medium">Привязать к счету / изменить сумму</p>{lockedResident ? <p className="text-[12px] text-[#545458]">Резидент: {residents.find(r => r.id === lockedResident) ? residentName(residents.find(r => r.id === lockedResident)!) : "выбран ранее"}. Остаток распределяется на его счета.</p> : <Field title="Резидент"><ResidentPicker residents={residents} value={residentId} onChange={id => { setResidentId(id); setInvoiceId(""); setCandidateData(null); setCandidatePage(1); setCandidatesLoading(!!id); }} /></Field>}
        {residentId && <><Field title="Счет"><select aria-label="Счет для привязки поступления" className={selectClass} disabled={busy || candidatesLoading} value={invoiceId} onChange={e => chooseInvoice(e.target.value)}><option value="">{candidatesLoading ? "Загружаем счета…" : "Выберите счет"}</option>{(candidateData?.invoices || []).filter(i => !i.archived).map(i => <option key={i.id} value={i.id}>№ {i.oneCNumber || i.number} · {money(i.amountMinor)} · осталось {money(payment(i).debt)}</option>)}</select></Field>{candidateData && candidateData.pages > 1 && <Pagination page={candidateData.page} pages={candidateData.pages} total={candidateData.total} disabled={candidatesLoading || busy} onChange={p => { setCandidatePage(p); setInvoiceId(""); setCandidateData(null); setCandidatesLoading(true); }} />}{candidateData && !candidateData.invoices.some(i => !i.archived) && <p className="text-[11px] text-[#636366]">На этой странице нет активных счетов. Выберите другую страницу или выставьте новый счет резиденту.</p>}</>}
        <Field title="Сумма распределения, ₽" hint={`Доступно для выбранного счета: ${money(available)}. Привязку к одному счету можно изменить повторным сохранением.`}><Input aria-label="Сумма распределения в рублях" value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" disabled={busy} required /></Field>
        <Button type="submit" disabled={busy || !invoiceId || candidatesLoading}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}Сохранить привязку</Button>
      </form>}
      {canManage && !transaction.ignored && !allocations.length && <Button size="sm" variant="ghost" disabled={busy} onClick={() => mutate("PATCH", { ignored: true })}>Не относится к резидентам</Button>}
      {canManage && allocations.length > 0 && <p className="text-[11px] leading-relaxed text-[#636366]">Снятие привязки пересчитает оплату счета и запись платежа. Если членство уже продлено автоматически, скорректируйте срок отдельно в карточке резидента.</p>}
    </div>}
  </Modal>;
}

const BANK_DESCRIPTIONS: Record<string, string> = {
  alfa: "Выписка по расчетному счету: загрузка поступлений и сопоставление с выставленными счетами.",
  tochka: "Выписка Open Banking и остаток по счету. Поступления сопоставляются со счетами резидентов.",
  tbank: "Выписка T-API и доступный остаток. Поступления сопоставляются со счетами резидентов.",
  onec: "Выставление счетов, обновление оплат и архива из бухгалтерии через OData.",
};
const AUTHORIZE_LABELS: Record<string, [string, string]> = { alfa: ["Alfa ID подключен", "Подключить через Alfa ID"], tochka: ["Вход через Точку выполнен", "Войти через Точку"] };

function ConnectionHelp({ provider }: { provider: Provider }) {
  if (provider === "alfa") return <><p>В Альфа-Бизнесе зарегистрируйте приложение для доступа к выписке. На сервере нужны Client ID, Client Secret и сертификат с ключом для mTLS. После настройки нажмите «Подключить через Alfa ID» и разрешите чтение операций.</p><p>Администратор сервера задает <code>ALFA_CLIENT_ID</code>, <code>ALFA_CLIENT_SECRET</code>, <code>ALFA_ACCOUNT_NUMBER</code>, <code>ALFA_TLS_CERT_PATH</code>, <code>ALFA_TLS_KEY_PATH</code> и <code>ALFA_REDIRECT_URI</code> — адрес HTTPS с путем <code>/api/finance/alfa/callback</code>.</p><p>Для рабочего счета: <code>ALFA_ENVIRONMENT=production</code>. Токены шифруются ключом <code>FINANCE_ENCRYPTION_KEY</code> — 64 шестнадцатеричных символа.</p></>;
  if (provider === "tochka") return <><p>Для тестов достаточно <code>TOCHKA_ACCOUNT_NUMBER</code>: песочница Точки отвечает учебными данными по общему токену. Для рабочего счета зарегистрируйте OAuth-приложение в интернет-банке Точки (Интеграции и API) — выписку Точка отдает только по OAuth с согласием владельца счета.</p><p>На сервере: <code>TOCHKA_ENVIRONMENT=production</code>, <code>TOCHKA_CLIENT_ID</code>, <code>TOCHKA_CLIENT_SECRET</code>, <code>TOCHKA_REDIRECT_URI</code> — адрес HTTPS с путем <code>/api/finance/tochka/callback</code>, и <code>TOCHKA_ACCOUNT_NUMBER</code>. Затем нажмите «Войти через Точку» и подтвердите доступ к счетам, остаткам и выпискам.</p><p>Только остаток без выписки можно читать JWT-ключом: <code>TOCHKA_JWT</code>. Если Node.js не доверяет сертификату банка, укажите цепочку Russian Trusted Root CA в <code>TOCHKA_TLS_CA_PATH</code>.</p></>;
  if (provider === "tbank") return <><p>В Т-Бизнесе откройте «Интеграции» → T-API и выпустите токен с доступом к счетам и выписке. Без токена используется песочница банка.</p><p>На сервере: <code>TBANK_ENVIRONMENT=production</code>, <code>TBANK_TOKEN</code> и <code>TBANK_ACCOUNT_NUMBER</code> — 20 цифр рублевого расчетного счета. Т-Банк использует сертификат Russian Trusted Root CA: путь к PEM-цепочке задайте в <code>TBANK_TLS_CA_PATH</code>, если сервер не доверяет ему.</p></>;
  return <><p>В 1С:Фреш включите доступ OData для базы и отдельного пользователя обмена. Адрес базы должен оканчиваться на <code>/odata/standard.odata/</code>. Доступность и состав данных зависят от вашей публикации 1С.</p><p>На сервере задайте <code>ONEC_ODATA_URL</code>, <code>ONEC_ODATA_USERNAME</code>, <code>ONEC_ODATA_PASSWORD</code>, <code>ONEC_ORGANIZATION_ID</code> и проверьте соответствие объектов вашей версии 1С; при необходимости задайте файл через <code>ONEC_MAPPING_PATH</code>. Для создания счетов используется шаблон существующего счета: <code>ONEC_INVOICE_TEMPLATE_ID</code>.</p><p>Обмен читает реальные счета и платежные документы 1С. Удаление или перенос в архив отражается в состоянии счета; история и банковские поступления сохраняются.</p></>;
}

function ConnectionCard({ connection, canManage, busy, onAuthorize, onToggle, onSync }: { connection: Connection; canManage: boolean; busy: boolean; onAuthorize: () => void; onToggle: () => void; onSync: () => void }) {
  const bank = connection.kind === "bank", labels = AUTHORIZE_LABELS[connection.id];
  const ready = connection.configured && connection.authorized;
  return <div className={`${panelClass} p-5`}><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-[16px] font-semibold">{connection.title}</h2><span className={`rounded-md px-2 py-1 text-[11px] ${connection.enabled ? "bg-emerald-50 text-emerald-700" : "bg-black/5 text-[#636366]"}`}>{connection.enabled ? "Обмен включен" : "Обмен выключен"}</span></div>
    <p className="mt-2 text-[12px] leading-relaxed text-[#545458]">{BANK_DESCRIPTIONS[connection.id]}</p>
    <div className="my-4 space-y-1.5 text-[11px] text-[#636366]"><p>Среда: <span className="text-[#3f3f44]">{bank ? connection.environment === "production" ? "Рабочий счет" : "Тестовая среда банка" : "1С:Фреш"}</span></p><p>Последний успешный обмен: <span className="text-[#3f3f44]">{date(connection.lastSuccessAt, true)}</span></p>{connection.authorization && labels && <p>Авторизация: <span className={connection.authorized ? "text-emerald-700" : "text-amber-700"}>{connection.authorized ? labels[0] : "нужен вход через банк"}</span></p>}{connection.balance && <p>Остаток: <span className={`font-medium ${connection.balance.balanceMinor < 0 ? "text-red-700" : "text-[#333]"}`}>{signedMoney(connection.balance.balanceMinor)}</span> <span className="text-[#86868b]">на {date(connection.balance.fetchedAt, true)}</span></p>}</div>
    {!connection.configured && <Notice kind="info">{connection.configurationError || "Настройте подключение на сервере."}</Notice>}{connection.lastError && <div className="mt-2"><Notice>{connection.lastError}</Notice></div>}
    {canManage && <div className="mt-4 flex flex-wrap gap-2">{connection.authorization && labels && <Button variant="outline" size="sm" disabled={busy || !connection.configured} onClick={onAuthorize}>{connection.authorized ? "Повторить авторизацию" : labels[1]}</Button>}<Button variant="outline" size="sm" disabled={busy || (!connection.enabled && !ready)} onClick={onToggle}>{connection.enabled ? "Выключить обмен" : "Включить обмен"}</Button><Button size="sm" disabled={busy || !connection.enabled || !ready} onClick={onSync}><RefreshCw className="h-3 w-3" />Синхронизировать</Button></div>}
    <details className="mt-5 border-t border-black/[0.06] pt-3"><summary className="flex cursor-pointer items-center gap-1.5 text-[12px] font-medium text-[#4a4a4f]"><CircleHelp className="h-3.5 w-3.5" />Как настроить подключение</summary><div className="mt-3 space-y-3 text-[11px] leading-relaxed text-[#545458]"><ConnectionHelp provider={connection.id} />{connection.id === "onec" || connection.id === "alfa" ? <p>Реквизиты для печати: <code>FINANCE_SELLER_NAME</code>, <code>FINANCE_SELLER_INN</code>, <code>FINANCE_SELLER_REQUISITES</code>. Для автоматического обновления запустите серверный процесс <code>npm run finance:worker</code>.</p> : <p>Для автоматического обновления запустите серверный процесс <code>npm run finance:worker</code>. Банк только читается: платежи и возвраты отсюда не создаются.</p>}<p>Ключи, пароли и сертификаты хранятся на сервере. Вводить их в чат или в карточку резидента не нужно.</p></div></details>
  </div>;
}
function BankRange({ busy, banks, onSync }: { busy: boolean; banks: Connection[]; onSync: (provider: Provider, from: string, until: string) => void }) {
  const [from, setFrom] = useState(""), [until, setUntil] = useState(""), [error, setError] = useState(""), [picked, setPicked] = useState<Provider | "">("");
  const provider = banks.some(b => b.id === picked) ? picked : banks[0]?.id ?? "", available = !!provider;
  function submit(event: FormEvent) { event.preventDefault(); setError(""); const a = Date.parse(`${from}T00:00:00Z`), b = Date.parse(`${until}T00:00:00Z`); if (!Number.isFinite(a) || !Number.isFinite(b) || a > b || b - a > 30 * 86400_000) { setError("Выберите период от 1 до 31 дня. Для более длинного периода загружайте выписку по частям."); return; } if (provider) onSync(provider, from, until); }
  return <form onSubmit={submit} className={`${panelClass} space-y-3 p-4`}><p className="flex items-center gap-1.5 text-[13px] font-medium"><Clock3 className="h-4 w-4 text-[#636366]" />Загрузить выписку за период</p><p className="text-[11px] text-[#636366]">Повторная загрузка не создает дубликаты поступлений. Один запуск — не более 31 дня.</p><div className="flex flex-wrap items-end gap-3">{banks.length > 1 && <div className="w-full sm:w-48"><Field title="Банк"><select className={selectClass} aria-label="Банк для загрузки выписки" value={provider} onChange={e => setPicked(e.target.value as Provider)} disabled={busy}>{banks.map(b => <option key={b.id} value={b.id}>{b.title}</option>)}</select></Field></div>}<div className="w-full sm:w-48"><Field title="С"><Input type="date" aria-label="Начало периода выписки" value={from} onChange={e => setFrom(e.target.value)} disabled={busy} required /></Field></div><div className="w-full sm:w-48"><Field title="По"><Input type="date" aria-label="Конец периода выписки" value={until} onChange={e => setUntil(e.target.value)} disabled={busy} required /></Field></div><Button type="submit" variant="outline" disabled={busy || !available || !from || !until}>Загрузить поступления</Button></div>{error && <Notice>{error}</Notice>}</form>;
}
