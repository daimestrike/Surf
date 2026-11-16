"use client";

import { Panel, Stat, Bars, SERIES } from "./charts";
import type { EngagementReport, Rate } from "@/lib/analytics/engagement";
import { ANALYTICS_METHODS } from "@/lib/analytics/methodology";

const percent = (r: Rate) => r.percent === null ? "—" : `${r.percent.toLocaleString("ru-RU")}%`;
const ratio = (r: Rate) => `${r.numerator} из ${r.denominator} · ${percent(r)}`;
const date = (v: string) => new Date(v).toLocaleString("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const rub = (n: number) => `${n.toLocaleString("ru-RU")} ₽`;

export function AnalyticsPeriod({ report }: { report: EngagementReport }) {
  return <p className="text-[11.5px] text-[#6e6e73]">Период действий: {date(report.period.from)} — {date(report.period.to)} МСК. Текущие статусы людей — на дату отчёта.</p>;
}

export function EngagementTab({ report: r }: { report: EngagementReport }) {
  const all = r.segments[0];
  return <div className="space-y-4">
    <Panel title="Вовлечённость — конкретные действия людей" hint="Общая база, резиденты и нерезиденты. Проценты всегда показаны вместе с основанием расчёта.">
      <p className="text-[12px] leading-relaxed text-[#3f3f44]">Учитываем входящие сообщения, записи и отмеченные посещения мероприятий и мастермайндов, ответы на опросы и отправленные знакомства в кофе. Простая доставка рассылки не считается вовлечением. Один человек в нескольких источниках считается один раз.</p>
    </Panel>
    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
      <Stat label="Идентифицированных людей" value={all.total} hint="вся известная база на дату отчёта" />
      <Stat label="Вовлечены за период" value={all.engaged} hint={ratio(all.engagement)} />
      <Stat label="Активны в 2+ разных дня" value={all.repeat.numerator} hint={ratio(all.repeat)} />
      <Stat label="Фактически посещали встречи" value={all.attended} hint="по отметке «Был»; люди, не места" />
    </div>
    <Panel title="Сегменты людей" hint="Резидент — членство оплачено на сегодня и человек не вышел. Нерезидент — любой другой известный человек.">
      <div className="overflow-x-auto"><table className="w-full min-w-[700px] text-[12px] text-left">
        <thead className="text-[#6e6e73]"><tr><th className="py-2">Сегмент</th><th>Людей в базе</th><th>Вовлечены</th><th>Доля вовлечённых</th><th>Активны в 2+ дня</th><th>Вовлечённые → посещение</th></tr></thead>
        <tbody>{r.segments.map(s => <tr key={s.key} className="border-t border-black/[0.06]"><th className="py-3 pr-3 font-medium">{s.label}</th><td>{s.total}</td><td>{s.engaged}</td><td>{ratio(s.engagement)}</td><td>{ratio(s.repeat)}</td><td>{ratio(s.attendance)}</td></tr>)}</tbody>
      </table></div>
      <p className="text-[11px] text-[#6e6e73]">Резиденты + нерезиденты = общая база. Сегмент определяется сейчас: человек, пришедший гостем и затем оплативший членство, уже входит в резидентов. Посещения — доля вовлечённых с хотя бы одной отметкой «Был»; без отметок показатель занижен. Для конверсии к оплате ниже используется порядок дат.</p>
    </Panel>
    <div className="grid lg:grid-cols-2 gap-4">
      <Panel title="Из кого состоят нерезиденты" hint="Категории не пересекаются; показываем и численность, и действия.">
        <div className="space-y-3">{r.nonresidentGroups.map(s => <div key={s.key} className="flex justify-between gap-3 text-[12px]"><span>{s.label}<span className="block text-[11px] text-[#6e6e73]">{s.total} чел. в базе</span></span><span className="text-right tabular-nums">{ratio(s.engagement)}<span className="block text-[10.5px] text-[#6e6e73]">вовлечены</span></span></div>)}</div>
      </Panel>
      <Panel title="Уникальные вовлечённые по месяцам" hint="Текущий статус резидента сохраняется для всех месяцев. Сумма месяцев больше итога, если люди возвращаются.">
        <Bars series={[
          { name: "Резиденты", data: r.byMonth.map(m => ({ label: m.key, value: m.residents })), color: SERIES[2] },
          { name: "Нерезиденты", data: r.byMonth.map(m => ({ label: m.key, value: m.nonresidents })), color: SERIES[0] },
        ]} />
      </Panel>
    </div>
    <Panel title="Что именно делают люди" hint="Строки пересекаются: один человек может попасть в несколько действий.">
      <div className="overflow-x-auto"><table className="w-full min-w-[550px] text-[12px] text-left"><thead className="text-[#6e6e73]"><tr><th className="py-2">Действие</th><th>Уникальных людей</th><th>Записей действий</th><th>От всех вовлечённых</th></tr></thead><tbody>{r.byAction.map(a => <tr key={a.key} className="border-t border-black/[0.06]"><th className="py-2.5 font-medium">{a.label}</th><td>{a.people}</td><td>{a.actions}</td><td>{ratio(a.share)}</td></tr>)}</tbody></table></div>
      <p className="text-[11px] text-[#6e6e73]">Кофе: одна пара = два действия людей; подтверждена отправка знакомства, а не встреча. Опросы: несколько выбранных вариантов = несколько записей ответов, но человек один. Автоматическая запись или запись менеджером тоже учитывается.</p>
    </Panel>
    <Conversions report={r} />
    <DataQuality report={r} />
  </div>;
}

function Conversions({ report: r }: { report: EngagementReport }) {
  const c = r.conversion;
  return <Panel title="Конверсии к оплате членства" hint="Уникальные люди и последовательность дат. Оплата в отчётном периоде после первого учитываемого действия.">
    <div className="grid lg:grid-cols-2 gap-5 text-[12px] leading-relaxed">
      <div><h3 className="font-semibold text-[14px]">Вовлечённость → первая известная оплата</h3><p className="text-[24px] font-semibold py-2">{ratio(c.engagedToMembership)}</p><p>Числитель — оплатившие членство после первого действия в этом периоде: <b>{c.engagedToMembership.numerator}</b> чел. Знаменатель — вовлечённые без известной предшествующей оплаты и без неопределённой истории членства: <b>{c.engagedToMembership.denominator}</b> чел.</p><p className="text-[#6e6e73] mt-2">Исключены из основания: уже платили до действия — {c.alreadyPaid}; неизвестна история членства — {c.unknownHistory}. Среднее время от действия до оплаты: {c.avgDaysToMembership === null ? "нет данных" : `${c.avgDaysToMembership} дн.`}.</p></div>
      <div><h3 className="font-semibold text-[14px]">Новые заявители → первая известная оплата</h3><p className="text-[24px] font-semibold py-2">{ratio(c.leadsToMembership)}</p><p>Числитель — люди с первой заявкой в периоде и первой известной оплатой не раньше заявки: <b>{c.leadsToMembership.numerator}</b> чел. Знаменатель — уникальные люди, чья первая заявка создана в этом периоде: <b>{c.leadsToMembership.denominator}</b> чел.</p><p className="text-[#6e6e73] mt-2">Несколько заявок в разных ботах не увеличивают число людей. Без даты оплаты у новых заявителей: {c.leadPaymentsWithoutDate}; они не включены в числитель временной конверсии.</p></div>
    </div>
    <p className="text-[11px] text-[#6e6e73]">Эти показатели не равны доле резидентов в текущей базе. Они показывают наблюдаемый переход к первой известной оплате, без утверждения о причинности. При пустой базе — прочерк.</p>
  </Panel>;
}

export function DataQuality({ report: r }: { report: EngagementReport }) {
  const q = r.quality;
  return <Panel title="Полнота данных и границы расчёта" hint="Что включено в итог и что нельзя надёжно восстановить.">
    <ul className="space-y-2 text-[12px] text-[#3f3f44] list-disc pl-4">
      <li>Исключены сотрудники: {q.excludedStaff}; карточки-дубли: {q.excludedDuplicates}.</li>
      <li>Гостевых записей без надёжного сопоставления: {q.unidentifiedGuests}, в том числе с неоднозначным телефоном: {q.ambiguousGuests}. Они не включены в уникальных людей и конверсию; места и отметки посещения учитываются отдельно.</li>
      <li>Подтверждённых мест на прошедших мероприятиях и мастермайндах: {q.confirmedSeats ?? 0}; без отметки посещения: {q.unmarked ?? 0}. Отсутствие отметки не означает неявку.</li>
      <li>Отправленных знакомств без даты: {q.coffeeWithoutDate ?? 0}. Они не приписываются выбранному периоду.</li>
      <li>Всего оплаченных заявок без даты первого подтверждения оплаты: {q.paidLeadsWithoutDate ?? 0}. Дата последней правки заявки не используется как дата оплаты.</li>
      <li>В базе нет полного рекламного охвата, подтверждения прочтения всех сообщений и полной истории кликов бота продаж. Конверсии от увидевших рекламу или прочитавших рассылку не вычисляются.</li>
      <li>Текущие сегменты и текущие статусы записей применяются на дату отчёта. Удалённые действия, отменённые записи без журнала и неизвестные старые оплаты восстановить нельзя.</li>
    </ul>
  </Panel>;
}

export function MethodologyTab() {
  const groups = [...new Set(ANALYTICS_METHODS.map(m => m.group))];
  return <div className="space-y-4">{groups.map(group => <Panel key={group} title={group}><div className="space-y-5">{ANALYTICS_METHODS.filter(m => m.group === group).map(m => <article key={m.title} className="text-[12px] leading-relaxed"><h3 className="text-[13px] font-semibold mb-1">{m.title}</h3><p className="rounded-lg bg-black/[0.035] px-3 py-2 font-medium">{m.formula}</p><p className="text-[#6e6e73] mt-2">{m.detail}</p></article>)}</div></Panel>)}</div>;
}

export function AnalyticsSummary({ report: r, money, residents, events }: {
  report: EngagementReport; money: { total: number; membership: number; events: number; mastermind: number; invoices: number };
  residents: { paying: number; total: number; joinedInPeriod: number; leftInPeriod: number };
  events: { count: number; registrations: number; attendance: number | null; markedShare: number };
}) {
  const [all, paid, other] = r.segments;
  const c = r.conversion;
  const popular = [...r.byAction].sort((a, b) => b.people - a.people)[0];
  return <div className="space-y-4">
    <Panel title="Итог за выбранный период" hint="Факты, основания и ограничения — без смешивания людей, записей и денег.">
      <ol className="list-decimal pl-5 space-y-4 text-[13px] leading-relaxed">
        <li><b>База и текущий состав.</b> Идентифицированная база — {all.total} чел.: с оплаченным членством {paid.total}, нерезидентов {other.total}. Карточек в клубе — {residents.total}, включая без срока и с просроченным членством. За период создано карточек — {residents.joinedInPeriod}; людей с зафиксированным выходом — {residents.leftInPeriod}. Создание карточки не равно оплате.</li>
        <li><b>Вовлечённость.</b> Вовлечены {ratio(all.engagement)}. Среди резидентов — {ratio(paid.engagement)}, среди нерезидентов — {ratio(other.engagement)}. Активность минимум в два дня показали {ratio(all.repeat)} вовлечённых; по отметкам о посещении мероприятия или мастермайнда — {all.attended} уникальных чел.{popular?.people ? ` Больше всего людей зафиксировано в действии «${popular.label}»: ${popular.people}.` : " За период учитываемых действий не зафиксировано."}</li>
        <li><b>Переход к оплате.</b> Среди вовлечённых с определимой историей до первой оплаты конверсия составила {ratio(c.engagedToMembership)}. Уже плативших до действия исключено {c.alreadyPaid}, с неизвестной историей — {c.unknownHistory}. У новых уникальных заявителей конверсия составила {ratio(c.leadsToMembership)}. Без основания показатель не равен 0% — он не определён.</li>
        <li><b>Мероприятия.</b> Прошедших событий — {events.count}; подтверждённых мест — {events.registrations}, включая гостей и повторные участия одного человека. Посещаемость среди отмеченных — {events.attendance === null ? "не определена" : `${events.attendance}%`}; отметками покрыто {events.markedShare}% мест. Это число участий, а не уникальных людей.</li>
        <li><b>Деньги.</b> Учётные поступления — {rub(money.total)}: членство {rub(money.membership)}, мероприятия {rub(money.events)}, мастермайнды {rub(money.mastermind)}, прочие счета {rub(money.invoices)}. Правила источников, возвратов и оценки по цене события приведены во вкладке «Как считаем».</li>
        <li><b>Что проверить перед выводами.</b> Посещения без отметок, гостей без идентификаторов и оплаты без даты. При неполной истории низкая наблюдаемая активность не доказывает отсутствие интереса; текущий статус резидента не описывает статус человека в прошлом. Данные обновлены на {date(r.period.to)} МСК.</li>
      </ol>
    </Panel>
    <DataQuality report={r} />
  </div>;
}
