"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useCanAccess } from "@/components/admin/role-context";
import { CardLink } from "@/components/admin/pipeline/card-provider";
import { BarChart3, Loader2 } from "lucide-react";
import { PageHelp } from "@/components/ui/page-help";
import { Stat, Bars, HBars, Panel, SERIES } from "@/components/admin/charts";
import { cn } from "@/lib/utils";
import { AnalyticsPeriod, EngagementTab, MethodologyTab, AnalyticsSummary } from "@/components/admin/analytics-detail";
import type { EngagementReport } from "@/lib/analytics/engagement";
import { RevenueTab } from "@/components/admin/revenue-tab";

interface P { label: string; value: number }
interface Data {
  months: number; detail: EngagementReport;
  residents: {
    paying: number; total: number; onboarding: number; active: number; expiring: number; expired: number; noMembership: number; left: number;
    leftInPeriod: number; joinedInPeriod: number; joinedByMonth: P[]; leftByMonth: P[]; inClubByMonth: P[];
    byTariff: P[]; bySource: P[]; byField: P[]; leaveReasons: P[];
    atRisk: Array<{ id: string; name: string; paidUntil: string | null; state: string }>;
  };
  retention: Array<{ label: string; cohort: number; kept: number; pct: number }>;
  funnel: {
    total: number; paid: number; rejected: number; inProgress: number; conversion: number; avgDaysToPaid: number | null; datedPayments: number; undatedPayments: number;
    steps: P[]; byStage: P[]; leadsByMonth: P[]; paidByMonth: P[];
    bySource: Array<P & { paid: number }>; byRequest: P[]; byRole: P[]; byCity: P[]; rejectReasons: P[]; dropOffStep: P[];
  };
  events: {
    count: number; upcoming: number; registrations: number; avgPerEvent: number; attendance: number | null; markedShare: number; revenue: number; engaged: number | null;
    byMonth: Array<{ label: string; events: number; participants: number; came: number }>;
    byCategory: Array<P & { participants: number; attendance: number | null }>;
    rows: Array<{ id: string; title: string; date: string; category: string; registered: number; guests: number; seats: number; fill: number | null; marked: number; came: number; attendance: number | null; revenue: number }>;
    topResidents: Array<{ id: string; name: string; events: number; came: number }>;
  };
  groups: { list: Array<{ id: string; name: string; kind: string; members: number; onboarding: number; expiring: number; eventsPerMember: number; attendance: number | null; groupEvents: number }>; ungrouped: number };
  coffee: { total: number; introduced: number; declined: number; proposed: number; avgRating: number | null; byMonth: P[]; residentsWithCoffee: number };
  tasks: { open: number; overdue: number; done: number; byAssignee: P[] };
  money: {
    total: number;
    membership: number; membershipByMonth: P[];
    events: number; eventsByMonth: P[];
    mastermind: number; mastermindByMonth: P[];
    invoices: number; invoicesByMonth: P[];
    receivables: { mastermind: { debt: number; unpaidCount: number }; invoices: { debt: number; unpaidCount: number } };
  };
}

const TABS = [
  { key: "overview", label: "Обзор" },
  { key: "engagement", label: "Вовлечённость" },
  { key: "revenue", label: "Выручка" },
  { key: "funnel", label: "Воронка" },
  { key: "events", label: "Мероприятия" },
  { key: "residents", label: "Резиденты и группы" },
  { key: "methodology", label: "Как считаем" },
  { key: "summary", label: "Итог" },
] as const;

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit", timeZone: "Europe/Moscow" });
const rub = (n: number) => `${n.toLocaleString("ru-RU")} ₽`;

/**
 * Аналитика клуба. Четыре вкладки: обзор, воронка продаж, мероприятия
 * с посещаемостью, резиденты с группами и удержанием. Период — переключатель
 * сверху, влияет на всё, что «за период»; текущие состояния (сколько в клубе)
 * от периода не зависят.
 */
export default function AnalyticsPage() {
  const [months, setMonths] = useState(6);
  // ?tab= — ссылка из задачи или заметки ведёт сразу на нужную вкладку
  const linked = useSearchParams().get("tab");
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>(() => TABS.find(t => t.key === linked)?.key ?? "overview");
  const [loaded, setLoaded] = useState<Data | null>(null);
  const [error, setError] = useState<{ months: number; text: string } | null>(null);
  const d = loaded?.months === months ? loaded : null;
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/analytics?months=${months}`, { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          throw new Error(body.error || "Не удалось загрузить аналитику");
        }
        return response.json();
      })
      .then(data => { if (!controller.signal.aborted) { setLoaded(data); setError(null); } })
      .catch(e => { if (!controller.signal.aborted) setError({ months, text: e.message }); });
    return () => controller.abort();
  }, [months]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2.5 mr-auto">
          <BarChart3 className="h-5 w-5 text-[#111]" />
          <h1 className="font-heading font-bold text-[20px] text-[#111] tracking-[-0.02em]">Аналитика</h1>
          <PageHelp title="Аналитика" description="Цифры по клубу: воронка, мероприятия, посещаемость, резиденты и группы." sections={HELP} />
        </div>
        <div className="flex rounded-lg border border-black/10 bg-white/70 p-0.5">
          {[3, 6, 12, 24].map(m => (
            <button key={m} onClick={() => setMonths(m)} className={cn("px-2.5 h-7 rounded-md text-[12px] transition-colors", months === m ? "bg-[#111] text-white" : "text-[#6e6e73] hover:text-[#111]")}>{m} мес.</button>
          ))}
        </div>
      </div>

      {d && <AnalyticsPeriod report={d.detail} />}
      <div className="flex gap-1 border-b border-black/[0.06] overflow-x-auto">
        {TABS.map(t => (
          <button key={t.key} onClick={() => setTab(t.key)} className={cn("shrink-0 px-3 py-2 text-[13px] border-b-2 -mb-px transition-colors", tab === t.key ? "border-[#111] text-[#111] font-medium" : "border-transparent text-[#8e8e93] hover:text-[#111]")}>{t.label}</button>
        ))}
      </div>

      {error?.months === months ? <p role="alert" className="text-sm text-red-600 py-8">{error.text}</p> : !d ? <div className="flex justify-center py-20"><Loader2 className="h-6 w-6 animate-spin text-[#bbb]" /></div> : (
        <>
          {tab === "engagement" && <EngagementTab report={d.detail} />}
          {tab === "methodology" && <MethodologyTab />}
          {tab === "summary" && <AnalyticsSummary report={d.detail} money={d.money} residents={d.residents} events={d.events} />}
          {tab === "overview" && <Overview d={d} onRevenue={() => setTab("revenue")} />}
          {tab === "revenue" && <RevenueTab months={months} />}
          {tab === "funnel" && <FunnelTab d={d} />}
          {tab === "events" && <EventsTab />}
          {tab === "residents" && <ResidentsTab d={d} />}
        </>
      )}
    </div>
  );
}

function Overview({ d, onRevenue }: { d: Data; onRevenue: () => void }) {
  const r = d.residents;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {/* Резиденты — те, кто платит; все остальные в клубе — в подсказке */}
        <Stat label="Резиденты · платят" value={r.paying} tone="good" hint={`всего в клубе ${r.total} · ${r.onboarding} на внедрении`} />
        <Stat label="Истекает / просрочено" value={r.expiring + r.expired} tone={r.expired > 0 ? "bad" : r.expiring > 0 ? "warn" : undefined} hint={`${r.expired} уже просрочено`} />
        <Stat label="Новые карточки за период" value={r.joinedInPeriod} tone="good" hint={`вышли: ${r.leftInPeriod}`} />
        <Stat label="Конверсия заявок" value={d.funnel.conversion} suffix="%" hint={`${d.funnel.paid} из ${d.funnel.total} заявок`} />
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label="Мероприятий" value={d.events.count} hint={`впереди ещё ${d.events.upcoming}`} />
        <Stat label="Посещаемость" value={d.events.attendance} suffix="%" hint={d.events.markedShare < 100 ? `отмечено ${d.events.markedShare}% участников` : "по отметкам «был»"} />
        <Stat label="Вовлечены · все люди" value={d.detail.segments[0].engagement.percent} suffix="%" hint={`${d.detail.segments[0].engaged} из ${d.detail.segments[0].total} · все виды действий`} />
        {/* Сумма всех источников — та же, что во вкладке «Выручка»; клик ведёт туда */}
        <button onClick={onRevenue} className="text-left" title="Развернуть выручку">
          <Stat
            label="Выручка за период"
            value={rub(d.money.total)}
            hint={[
              d.money.membership && `членство ${rub(d.money.membership)}`,
              d.money.events && `события ${rub(d.money.events)}`,
              d.money.mastermind && `мастермайнды ${rub(d.money.mastermind)}`,
              d.money.invoices && `счета ${rub(d.money.invoices)}`,
            ].filter(Boolean).join(" · ") || "поступлений нет"}
          />
        </button>
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <Panel title="Новые карточки и выходы" hint="Создание карточки не равно вступлению или оплате">
          <Bars series={[{ name: "Созданы карточки", data: r.joinedByMonth }, { name: "Вышли", data: r.leftByMonth, color: SERIES[1] }]} />
        </Panel>
        <Panel title="Заявки и оплаты" hint="Новые заявки в боте продаж и подтверждённые оплаты">
          <Bars series={[{ name: "Заявки", data: d.funnel.leadsByMonth }, { name: "Оплатили", data: d.funnel.paidByMonth, color: SERIES[2] }]} />
        </Panel>
        <Panel title="Мероприятия и участники" hint="Подтверждённые участники и отмеченные «был»">
          <Bars series={[
            { name: "Участников", data: d.events.byMonth.map(m => ({ label: m.label, value: m.participants })) },
            { name: "Пришли", data: d.events.byMonth.map(m => ({ label: m.label, value: m.came })), color: SERIES[2] },
          ]} />
        </Panel>
        <Panel
          title="Деньги"
          hint={`Все поступления, ₽${d.money.receivables.invoices.debt + d.money.receivables.mastermind.debt > 0 ? ` · долг по счетам ${rub(d.money.receivables.invoices.debt + d.money.receivables.mastermind.debt)}` : ""}`}
          right={<button onClick={onRevenue} className="text-[11.5px] text-[#6e6e73] hover:text-[#111]">развернуть →</button>}
        >
          <Bars series={[
            { name: "Членство", data: d.money.membershipByMonth },
            { name: "Мероприятия", data: d.money.eventsByMonth, color: SERIES[3] },
            { name: "Мастермайнды", data: d.money.mastermindByMonth, color: SERIES[2] },
            { name: "Прочие счета", data: d.money.invoicesByMonth, color: SERIES[1] },
          ]} unit=" ₽" />
        </Panel>
      </div>

      <div className="grid lg:grid-cols-3 gap-4">
        <Panel title="Задачи сотрудников" hint="Открытые по ответственным">
          <div className="flex gap-4 mb-2 text-[12px]"><span>Открыто <b>{d.tasks.open}</b></span><span className={d.tasks.overdue ? "text-red-600" : ""}>Просрочено <b>{d.tasks.overdue}</b></span><span className="text-[#8e8e93]">Закрыто {d.tasks.done}</span></div>
          <HBars data={d.tasks.byAssignee} />
        </Panel>
        <Panel title="Квантум Кофе" hint="Знакомства за всё время">
          <div className="grid grid-cols-3 gap-2 text-center mb-2">
            <div><p className="text-[18px] font-semibold">{d.coffee.introduced}</p><p className="text-[10.5px] text-[#8e8e93]">отправлено</p></div>
            <div><p className="text-[18px] font-semibold">{d.coffee.avgRating ?? "—"}</p><p className="text-[10.5px] text-[#8e8e93]">средняя оценка</p></div>
            <div><p className="text-[18px] font-semibold">{d.coffee.residentsWithCoffee}%</p><p className="text-[10.5px] text-[#8e8e93]">резидентов знакомили</p></div>
          </div>
          <Bars series={[{ name: "Знакомств", data: d.coffee.byMonth, color: SERIES[2] }]} height={100} />
        </Panel>
        <Panel title="Риск оттока" hint="Нет отмеченных посещений 90 дней и входящих сообщений 60 дней; это повод проверить, а не вывод об уходе">
          {r.atRisk.length === 0 ? <p className="text-[12px] text-[#c7c7cc]">Таких нет</p> : (
            <ul className="space-y-1 max-h-[220px] overflow-y-auto">
              {r.atRisk.map(u => (
                <li key={u.id} className="flex justify-between gap-2 text-[12px]">
                  <CardLink kind="user" id={u.id} className="text-[#1d1d1f] hover:underline truncate">{u.name}</CardLink>
                  <span className={cn("shrink-0", u.state === "expired" ? "text-red-600" : u.state === "expiring" ? "text-amber-700" : "text-[#aeaeb2]")}>{u.paidUntil ? `до ${fmtDate(u.paidUntil)}` : "без срока"}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}

function FunnelTab({ d }: { d: Data }) {
  const f = d.funnel;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label="Заявок за период" value={f.total} hint={`в работе ${f.inProgress}`} />
        <Stat label="Оплатили" value={f.paid} tone="good" />
        <Stat label="Конверсия" value={f.conversion} suffix="%" />
        <Stat label="Дней до оплаты" value={f.avgDaysToPaid} hint={`от создания заявки до подтверждения оплаты · с датой ${f.datedPayments}, без даты ${f.undatedPayments}`} />
      </div>
      <div className="grid lg:grid-cols-2 gap-4">
        <Panel title="Зафиксированные этапы заявок" hint="Текущий статус или явная запись в журнале; пропущенные стадии не достраиваются.">
          <div className="space-y-2 text-[12px]">{f.steps.map(step => <div key={step.label} className="flex justify-between gap-3 border-b border-black/[0.04] py-1"><span>{step.label}</span><span className="tabular-nums">{step.value} из {f.total} · {f.total ? `${Math.round(step.value / f.total * 100)}%` : "—"}</span></div>)}</div>
          <p className="text-[11px] text-[#8e8e93]">Этапы могут пропускаться, поэтому строки не обязаны последовательно уменьшаться. Здесь считаются записи заявок. Уникальные люди и конверсия после вовлечения — на вкладке «Вовлечённость».</p>
        </Panel>
        <Panel title="Сейчас на стадиях" hint="Все незакрытые заявки, вне периода">
          <HBars data={f.byStage} />
        </Panel>
        <Panel title="Источники" hint="Метка из ссылки-приглашения → сколько оплатили">
          <HBars data={f.bySource} extra={p => `оплатили ${(p as P & { paid: number }).paid}`} />
        </Panel>
        <Panel title="Причины отказа">
          <HBars data={f.rejectReasons} color={SERIES[1]} />
        </Panel>
        <Panel title="Кто приходит" hint="Ответы в воронке знакомства">
          <div className="grid sm:grid-cols-3 gap-4">
            <div><p className="text-[11px] text-[#8e8e93] mb-1.5">Запрос</p><HBars data={f.byRequest} /></div>
            <div><p className="text-[11px] text-[#8e8e93] mb-1.5">Роль</p><HBars data={f.byRole} /></div>
            <div><p className="text-[11px] text-[#8e8e93] mb-1.5">Город</p><HBars data={f.byCity} /></div>
          </div>
        </Panel>
        <Panel title="Где отваливаются" hint="Заявки, застрявшие на экране сценария и не пошедшие дальше">
          <HBars data={f.dropOffStep} color={SERIES[1]} />
        </Panel>
      </div>
    </div>
  );
}

function EventsTab() {
  const canAccess = useCanAccess();
  return <Panel title="Аналитика мероприятий находится в разделе «Мероприятия»" hint="Она доступна всем сотрудникам с доступом к этому разделу.">
    {canAccess("/events") ? <Link href="/events?view=analytics" className="text-[13px] underline">Открыть аналитику мероприятий →</Link> : <p className="text-[12px] text-[#888]">Попросите супер-администратора открыть раздел «Мероприятия».</p>}
  </Panel>;
}

function ResidentsTab({ d }: { d: Data }) {
  const r = d.residents;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <Stat label="Резиденты · платят" value={r.paying} tone="good" hint="членство оплачено на сегодня" />
        <Stat label="Всего в клубе" value={r.total} hint="включая без членства и должников" />
        <Stat label="Внедрение" value={r.onboarding} />
        <Stat label="Действующее членство" value={r.active} tone="good" />
        <Stat label="Истекает" value={r.expiring} tone={r.expiring ? "warn" : undefined} />
        <Stat label="Просрочено" value={r.expired} tone={r.expired ? "bad" : undefined} hint={`${r.noMembership} без срока`} />
      </div>
      <div className="grid lg:grid-cols-2 gap-4">
        <Panel title="Численность клуба" hint="Оценка по дате вступления, а без неё — по дате создания карточки">
          <Bars series={[{ name: "В клубе", data: r.inClubByMonth, color: SERIES[2] }]} />
        </Panel>
        <Panel title="Удержание по когортам" hint="Из карточек, созданных в месяц, — сколько сейчас не на этапе «Вышел». Это не D30-удержание.">
          <div className="space-y-1.5">
            {d.retention.map(c => (
              <div key={c.label} className="grid grid-cols-[72px_minmax(0,1fr)_96px] gap-3 items-center text-[12px]">
                <span className="text-[#8e8e93]">{c.label}</span>
                <div className="h-2 rounded-full bg-black/[0.05] overflow-hidden"><div className="h-full rounded-full" style={{ width: `${c.pct}%`, background: c.pct >= 80 ? SERIES[2] : c.pct >= 50 ? SERIES[3] : SERIES[1] }} /></div>
                <span className="text-right tabular-nums">{c.cohort ? `${c.kept}/${c.cohort} · ${c.pct}%` : <span className="text-[#c7c7cc]">—</span>}</span>
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="Причины выхода" hint={`Всего вышли: ${r.left}`}>
          <HBars data={r.leaveReasons} color={SERIES[1]} />
        </Panel>
        <Panel title="По тарифам"><HBars data={r.byTariff} /></Panel>
        <Panel title="Откуда пришли" hint="Источник карточки"><HBars data={r.bySource} /></Panel>
        <Panel title="Направления бизнеса" hint="Из анкеты, топ-12"><HBars data={r.byField} color={SERIES[2]} /></Panel>
        <Panel title="Группы" hint={`Вне групп: ${d.groups.ungrouped}`}>
          <div className="overflow-x-auto -mx-4 px-4">
            <table className="w-full text-[12px] min-w-[520px]">
              <thead><tr className="text-[10.5px] uppercase tracking-wide text-[#aeaeb2] text-left">
                <th className="py-1.5 font-medium">Группа</th><th className="font-medium text-right">Состав</th><th className="font-medium text-right">Внедрение</th>
                <th className="font-medium text-right">Истекает</th><th className="font-medium text-right">Событий / чел.</th><th className="font-medium text-right">Посещ.</th><th className="font-medium text-right">Встреч группы</th>
              </tr></thead>
              <tbody>
                {d.groups.list.map(g => (
                  <tr key={g.id} className="border-t border-black/[0.05]">
                    <td className="py-1.5 text-[#1d1d1f]">{g.name}</td>
                    <td className="text-right tabular-nums">{g.members}</td>
                    <td className="text-right tabular-nums text-[#8e8e93]">{g.onboarding || ""}</td>
                    <td className={cn("text-right tabular-nums", g.expiring ? "text-amber-700" : "text-[#8e8e93]")}>{g.expiring || ""}</td>
                    <td className="text-right tabular-nums">{g.eventsPerMember}</td>
                    <td className="text-right tabular-nums">{g.attendance !== null ? `${g.attendance}%` : "—"}</td>
                    <td className="text-right tabular-nums text-[#8e8e93]">{g.groupEvents || ""}</td>
                  </tr>
                ))}
                {d.groups.list.length === 0 && <tr><td colSpan={7} className="py-4 text-center text-[#c7c7cc]">Групп нет</td></tr>}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>
  );
}

const HELP = [
  { icon: "📅", title: "Период", body: "Переключатель сверху задаёт окно для всего, что «за период»: заявки, вошедшие, мероприятия, деньги. Текущие состояния — сколько в клубе, у кого истекает — от периода не зависят." },
  { icon: "✅", title: "Посещаемость", body: "Считается по отметкам «был / не пришёл», которые ставятся в карточке прошедшего мероприятия в разделе «Мероприятия». Пока отметок нет — показывается прочерк, а не ноль." },
  { icon: "🧭", title: "Воронка", body: "Этапы считаются по явным записям журнала и текущим статусам. Пропущенные этапы не достраиваются. Во вкладке «Воронка» считаются заявки, во вкладке «Вовлечённость» — уникальные люди. Формулы доступны в «Как считаем»." },
  { icon: "📉", title: "Удержание и риск", body: "Когорта — карточки, созданные в месяц; удержание здесь — доля тех, кто сейчас не вышел из клуба, без выравнивания возраста когорт. Список для внимания: нет отмеченных посещений 90 дней и входящих сообщений 60 дней. Это эвристика, а не доказательство ухода." },
];
