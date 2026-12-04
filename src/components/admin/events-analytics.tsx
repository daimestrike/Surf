"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Panel, Stat, Bars, SERIES } from "./charts";
import { ExportCheckbox, ExportToolbar, useExportSelection } from "./export-selection";
import { PeriodPicker, periodQuery, type Period } from "./analytics-period";
import { PeopleInterests } from "./people-interests";
import type { EventAnalyticsData } from "@/lib/analytics/events";

const rub = (n: number) => `${n.toLocaleString("ru-RU")} ₽`;
const date = (d: string) => new Date(d).toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" });
const ratio = (r: { numerator: number; denominator: number; percent: number | null }) => `${r.numerator} из ${r.denominator} · ${r.percent === null ? "—" : `${r.percent.toLocaleString("ru-RU")}%`}`;

export function EventsAnalytics() {
  const [period, setPeriod] = useState<Period>({ kind: "months", n: 6 }), query = periodQuery(period);
  const [loaded, setLoaded] = useState<{ query: string; data: EventAnalyticsData } | null>(null);
  const [error, setError] = useState<{ query: string; text: string } | null>(null), [exportError, setExportError] = useState("");
  const d = loaded?.query === query ? loaded.data : null;
  const selection = useExportSelection(`events:${query}`, d?.rows ?? [], r => r.id, r => r.revenue);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/events/analytics?${query}`, { signal: controller.signal, cache: "no-store" })
      .then(async response => { if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "Не удалось загрузить аналитику мероприятий"); return response.json(); })
      .then(data => { if (!controller.signal.aborted) { setLoaded({ query, data }); setError(null); } })
      .catch(e => { if (!controller.signal.aborted) setError({ query, text: e.message }); });
    return () => controller.abort();
  }, [query]);
  const exportExcel = async (selectedOnly: boolean) => {
    if (!d) return;
    try {
      setExportError("");
      const rows = selectedOnly ? d.rows.filter(r => selection.has(r)) : d.rows;
      const { downloadFinancialExcel } = await import("@/lib/financial-export");
      downloadFinancialExcel({ title: "Мероприятия: участие и учётная выручка", note: `${selectedOnly ? "Выбранные мероприятия" : "Все мероприятия периода"} · ${date(d.period.from)} — ${date(d.period.to)} МСК`,
        columns: ["Дата по МСК", "Мероприятие", "Категория", "Подтверждённых участников", "Гостей", "Ждут подтверждения", "Пришли", "Отмечено", "Посещаемость", "Пришли без записи", "Учётная выручка, ₽"],
        rows: rows.map(r => [date(r.date), r.title, r.category, r.registered, r.guests, r.pending, r.came, r.marked, r.attendance === null ? "Нет отметок" : `${r.attendance}%`, r.walkIns, r.revenue]), amounts: [10],
      }, `мероприятия_${selectedOnly ? "выбранные" : "весь_период"}`);
    } catch { setExportError("Не удалось создать Excel-файл. Повторите выгрузку."); }
  };
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-3"><h2 className="font-semibold mr-auto text-[16px]">Аналитика мероприятий</h2><PeriodPicker value={period} onChange={setPeriod} /></div>
    {error?.query === query ? <p role="alert" className="text-sm text-red-600">{error.text}</p> : !d ? <div className="flex justify-center py-12"><Loader2 className="animate-spin h-6 w-6 text-[#6e6e73]" /></div> : <>
      <p className="text-[12px] text-[#636366]">Период: {date(d.period.from)} — {date(d.period.to)} МСК. Доступна всем сотрудникам, которым открыт раздел «Мероприятия».</p>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3"><Stat label="Прошедших мероприятий" value={d.count} hint={`будущих активных: ${d.upcoming}`} /><Stat label="Подтверждённых мест" value={d.registrations} hint={`ждут подтверждения: ${d.pendingRegistrations}`} /><Stat label="Посещаемость по отметкам" value={d.attendance} suffix="%" hint={`${d.came} пришли из ${d.marked} отмеченных · покрытие ${d.markedShare}%${d.walkIns ? ` · ещё ${d.walkIns} без записи` : ""}`} /><Stat label="Учётная выручка" value={rub(d.revenue)} hint="суммы участников, иначе цена события" /></div>
      <Panel title="Вовлечённость и посещения по сегментам" hint="Только записи и посещения мероприятий; переписка, кофе, опросы и мастермайнды сюда не входят.">
        <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-[12px]"><thead className="text-[#636366]"><tr><th className="py-2">Сегмент</th><th>Известных людей</th><th>Вовлечены</th><th>Доля вовлечённых</th><th>Вовлечённые → посещение</th></tr></thead><tbody>{d.people.segments.map(s => <tr key={s.key} className="border-t border-black/[0.06]"><th className="py-3 font-medium pr-2">{s.label}</th><td>{s.total}</td><td>{s.engaged}</td><td>{ratio(s.engagement)}</td><td>{ratio(s.attendance)}</td></tr>)}</tbody></table></div>
        <p className="text-[11px] text-[#636366]">Человек считается один раз. Резидент — с оплаченным членством на дату отчёта, остальные — нерезиденты. База включает известные карточки, заявки и идентифицированных гостей. Регистрация учитывается по дате записи, в том числе на будущее мероприятие; посещение — по дате прошедшего события.</p>
      </Panel>
      <div className="grid lg:grid-cols-2 gap-4"><Panel title="Мероприятия и участники по месяцам"><Bars series={[{ name: "Подтверждённые места", data: d.byMonth.map(m => ({ label: m.label, value: m.participants })) }, { name: "Пришли", data: d.byMonth.map(m => ({ label: m.label, value: m.came })), color: SERIES[2] }, { name: "Без записи", data: d.byMonth.map(m => ({ label: m.label, value: m.walkIns })), color: SERIES[3] }]} /></Panel>
        <Panel title="После вовлечения → оплата членства" hint="Наблюдаемая последовательность дат, без утверждения, что мероприятие стало причиной оплаты."><p className="text-[24px] font-semibold">{ratio(d.conversion.rate)}</p><p className="text-[12px] leading-relaxed text-[#4a4a4f]">Числитель — первая известная оплата членства после первой записи или посещения в этом периоде. Знаменатель — вовлечённые в мероприятия люди без более ранней оплаты и без неопределённой истории членства. Исключены ранее платившие: {d.conversion.alreadyPaid}; неизвестная история: {d.conversion.unknownHistory}. Среднее время до оплаты: {d.conversion.avgDays === null ? "нет данных" : `${d.conversion.avgDays} дн.`}.</p></Panel></div>
      <Panel title="Мероприятия и финансы за период" hint="Галочки выбирают мероприятия для Excel. Архивные прошедшие события входят в историю.">
        <ExportToolbar count={selection.count} amount={rub(selection.amount)} total={d.rows.length} onSelected={() => exportExcel(true)} onAll={() => exportExcel(false)} onClear={selection.clear} />
        {exportError && <p role="alert" className="text-[12px] text-red-600">{exportError}</p>}
        <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-[12px] text-left"><thead className="text-[#636366]"><tr><th className="py-2 pr-3"><ExportCheckbox checked={selection.all} mixed={selection.some} onChange={selection.togglePage} label="Выбрать все мероприятия периода" /></th><th>Дата</th><th>Мероприятие</th><th>Участников</th><th>Гостей</th><th>Пришли / отмечено</th><th>Без записи</th><th>Посещаемость</th><th className="text-right">Учётная выручка</th></tr></thead><tbody>{d.rows.map(row => <tr key={row.id} className="border-t border-black/[0.06]"><td className="py-3"><ExportCheckbox checked={selection.has(row)} onChange={() => selection.toggle(row)} label={`Выбрать мероприятие ${row.title}`} /></td><td className="pr-3 whitespace-nowrap">{date(row.date)}</td><th className="font-medium pr-3">{row.title}</th><td>{row.registered}</td><td>{row.guests}</td><td>{row.came} / {row.marked}</td><td>{row.walkIns || "—"}</td><td>{row.attendance === null ? "Нет отметок" : `${row.attendance}%`}</td><td className="text-right whitespace-nowrap">{rub(row.revenue)}</td></tr>)}</tbody></table>{!d.rows.length && <p className="py-5 text-center text-[12px] text-[#6e6e73]">В этом периоде прошедших мероприятий нет.</p>}</div>
      </Panel>
      <PeopleInterests query={query} />
      <Panel title="Как считаем и что проверить"><ul className="text-[12px] leading-relaxed list-disc pl-4 space-y-2"><li>Вовлечённость = уникальные люди с записью или отметкой «Был» за период ÷ известная идентифицированная база сегмента. Повторные записи одного человека не увеличивают число людей.</li><li>Посещаемость = отметки «Был» ÷ все отметки «Был / Не пришёл» среди записавшихся. Без отметок — прочерк; отсутствие отметки не считается неявкой. Подтверждённое место само по себе не означает посещение.</li><li>Пришли без записи — отдельно: поимённые (резиденты и гости, внесённые после начала) и счётчик «ещё без имени». В места и явку записавшихся они не идут; суммы поимённых входят в учётную выручку.</li><li>Учётная выручка = фактические суммы подтверждённых участников и гостей; без суммы используется цена платного события. Для бесплатных мероприятий — ноль. Это учёт участия, а не банковская выписка.</li><li>Гостевых записей без однозначного идентификатора: {d.quality.unidentifiedGuests}, из них неоднозначный телефон: {d.quality.ambiguousGuests}. Они остаются в подсчёте мест, но не в уникальных людях и конверсии.</li><li>Текущий месяц неполный. Текущий статус резидента применяется ко всем месяцам. При нулевом знаменателе конверсия не определена.</li></ul></Panel>
      <Panel title="Итог по мероприятиям"><p className="text-[13px] leading-relaxed">Прошедших событий: {d.count}. Подтверждённых мест: {d.registrations}; отмечено: {d.marked}, пришли: {d.came}. В мероприятиях вовлечены {ratio(d.people.segments[0].engagement)}, среди резидентов — {ratio(d.people.segments[1].engagement)}, среди нерезидентов — {ratio(d.people.segments[2].engagement)}. Учётная выручка: {rub(d.revenue)}. При неполных отметках посещаемость и доля посетивших требуют осторожной трактовки.</p></Panel>
    </>}
  </div>;
}
