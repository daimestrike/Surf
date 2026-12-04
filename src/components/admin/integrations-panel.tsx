"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, CircleHelp, Landmark, ListChecks, Loader2, RefreshCw, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CrmSummary } from "@/lib/crm/types";
import { PageIcon } from "@/components/admin/page-icon";

type Crm = {
  id: "amocrm" | "bitrix24"; title: string; configured: boolean; configurationError: string | null;
  summary: CrmSummary | null; summaryAt: string | null; lastError: string | null; lastErrorAt: string | null;
};

const panelClass = "rounded-2xl border border-black/[0.07] bg-white/85 shadow-[0_2px_12px_rgba(0,0,0,0.025)]";
const money = (minor: number) => new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 }).format(minor / 100);
const date = (value: string | null) => value ? new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(value)) : "—";

const HELP: Record<Crm["id"], React.ReactNode> = {
  amocrm: <><p>В amoCRM: Настройки → Интеграции → Создать интеграцию (приватная), на вкладке «Ключи» выпустите долгосрочный токен с доступом к сделкам, контактам и задачам.</p><p>На сервере задайте <code>AMOCRM_BASE_URL</code> — адрес аккаунта, например https://company.amocrm.ru, и <code>AMOCRM_TOKEN</code>. Необязательно: <code>AMOCRM_PIPELINE_ID</code> — воронка для новых заявок.</p><p>Заявки этапа «Новые» уходят в amoCRM сами через пару минут после появления: сделка с контактом, тегами «surf» и источником, анкета — примечанием. Когда анкета меняется (пришёл телефон, сменился этап), примечание обновляется. Выключить — <code>AMOCRM_AUTO_EXPORT=0</code>.</p></>,
  bitrix24: <><p>В Битрикс24: Разработчикам → Другое → Входящий вебхук. Отметьте права CRM и, для просроченных задач, Задачи.</p><p>На сервере задайте <code>BITRIX24_WEBHOOK_URL</code> — адрес вида https://портал.bitrix24.ru/rest/1/код/. Необязательно: <code>BITRIX24_CATEGORY_ID</code> — воронка сделок для новых заявок.</p></>,
};

export function IntegrationsPanel() {
  const [crms, setCrms] = useState<Crm[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/integrations/crm", { cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || `Не удалось загрузить интеграции (${res.status})`);
      setCrms(data.crms); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Не удалось загрузить интеграции"); }
  }, []);
  useEffect(() => { const timer = setTimeout(() => { void load(); }, 0); return () => clearTimeout(timer); }, [load]);

  async function refresh(provider: Crm["id"]) {
    setBusy(provider); setError("");
    try {
      const res = await fetch("/api/integrations/crm/refresh", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider }) });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Не удалось обновить данные CRM");
    } catch (e) { setError(e instanceof Error ? e.message : "Не удалось обновить данные CRM"); }
    finally { await load(); setBusy(""); }
  }

  return <div className="mx-auto max-w-[1200px] space-y-5 pb-8">
    <div><div className="flex items-center gap-2.5"><PageIcon /><h1 className="page-title">Интеграции</h1></div><p className="mt-1 text-[13px] text-[#545458]">CRM компании и банки: деньги в сделках, просроченные задачи и остатки на счетах в одном месте</p></div>
    {error && <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-[12px] text-red-700"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</div>}
    <Link href="/finance" className={`${panelClass} flex items-center justify-between gap-3 p-4 hover:bg-white`}>
      <span className="flex items-center gap-2.5"><Landmark className="h-5 w-5 text-[#636366]" /><span><span className="block text-[14px] font-semibold">Банки: Альфа-Бизнес, Точка, Т-Бизнес</span><span className="block text-[12px] text-[#545458]">Выписки, остатки и сверка оплат — в «Счета и оплаты» → «Подключения»</span></span></span>
      <span className="text-[12px] text-[#3f3f44]">Открыть →</span>
    </Link>
    {!crms ? <div className={`${panelClass} flex items-center justify-center gap-2 p-12 text-[13px] text-[#636366]`}><Loader2 className="h-5 w-5 animate-spin" />Загружаем интеграции…</div>
      : <div className="grid gap-4 lg:grid-cols-2">{crms.map(crm => <CrmCard key={crm.id} crm={crm} busy={busy === crm.id} disabled={!!busy} onRefresh={() => refresh(crm.id)} />)}</div>}
  </div>;
}

function CrmCard({ crm, busy, disabled, onRefresh }: { crm: Crm; busy: boolean; disabled: boolean; onRefresh: () => void }) {
  const s = crm.summary;
  return <div className={`${panelClass} p-5`}>
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-[16px] font-semibold">{crm.title}</h2><span className={`rounded-md px-2 py-1 text-[11px] ${crm.configured ? "bg-emerald-50 text-emerald-700" : "bg-black/5 text-[#636366]"}`}>{crm.configured ? "Подключена" : "Не настроена"}</span></div>
    <p className="mt-2 text-[12px] leading-relaxed text-[#545458]">Сводка открытых сделок по воронкам и просроченные задачи. Заявки из воронки клуба передаются сюда кнопкой в карточке.</p>
    {!crm.configured && <p className="mt-3 rounded-xl border border-amber-200/80 bg-amber-50/80 px-3 py-2 text-[12px] text-amber-800">{crm.configurationError}</p>}
    {crm.lastError && <p className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700">{crm.lastError} <span className="text-red-400">· {date(crm.lastErrorAt)}</span></p>}
    {s && <>
      <div className="mt-4 grid grid-cols-3 gap-2">
        {[{ label: "В открытых сделках", value: money(s.openAmountMinor), icon: Wallet }, { label: "Открытых сделок", value: String(s.openDeals), icon: Landmark }, { label: "Просрочено задач", value: s.overdueTasks === null ? "нет доступа" : String(s.overdueTasks), icon: ListChecks }]
          .map(card => <div key={card.label} className="rounded-xl bg-black/[0.03] p-3"><p className="flex items-center gap-1 text-[11px] text-[#636366]"><card.icon className="h-3 w-3" />{card.label}</p><p className={`mt-1 text-[16px] font-semibold tracking-[-0.02em] ${card.label === "Просрочено задач" && s.overdueTasks ? "text-red-700" : ""}`}>{card.value}</p></div>)}
      </div>
      <div className="mt-4 space-y-3">{s.pipelines.map(p => {
        const max = Math.max(1, ...p.stages.map(x => x.deals));
        return <div key={p.id}><p className="text-[12px] font-medium text-[#3f3f44]">{p.name}</p><div className="mt-1.5 space-y-1">{p.stages.map(stage => <div key={stage.id} className="grid grid-cols-[minmax(0,1fr)_44px_92px] items-center gap-2 text-[12px]">
          <div className="relative h-6 overflow-hidden rounded-md bg-black/[0.03]"><div className="absolute inset-y-0 left-0 rounded-md bg-[#111]/10" style={{ width: `${(stage.deals / max) * 100}%` }} /><span className="relative block truncate px-2 leading-6 text-[#333]">{stage.name}</span></div>
          <span className="text-right tabular-nums text-[#3f3f44]">{stage.deals}</span><span className="text-right tabular-nums text-[#636366]">{stage.amountMinor ? money(stage.amountMinor) : "—"}</span>
        </div>)}</div></div>;
      })}</div>
      {s.truncated && <p className="mt-2 text-[11px] text-amber-800">CRM большая: прочитана часть сделок или задач. Цифры — нижняя граница.</p>}
    </>}
    <div className="mt-4 flex flex-wrap items-center gap-3"><Button size="sm" disabled={disabled || !crm.configured} onClick={onRefresh}><RefreshCw className={`h-3 w-3 ${busy ? "animate-spin" : ""}`} />{busy ? "Читаем CRM…" : s ? "Обновить сводку" : "Загрузить сводку"}</Button><span className="text-[11px] text-[#6e6e73]">{crm.summaryAt ? `Сводка на ${date(crm.summaryAt)} · МСК` : "Сводка еще не загружалась"}</span></div>
    <details className="mt-5 border-t border-black/[0.06] pt-3"><summary className="flex cursor-pointer items-center gap-1.5 text-[12px] font-medium text-[#4a4a4f]"><CircleHelp className="h-3.5 w-3.5" />Как подключить</summary><div className="mt-3 space-y-3 text-[11px] leading-relaxed text-[#545458]">{HELP[crm.id]}<p>Токены и адреса вебхуков хранятся только на сервере и в интерфейс не попадают.</p></div></details>
  </div>;
}
