import { mskToUtc } from "./msk";

/**
 * Отчёт о посещаемости мероприятий за период (месяц или с даты по дату).
 *
 * Считаем только проведённые: не отменённые и уже начавшиеся. Посещение —
 * отметка «был» в карточке мероприятия (резиденты и гости) плюс те, кто пришёл
 * без записи (счётчик на входе). Средние и конверсия — по мероприятиям, где
 * посещаемость отмечали: неотмеченное событие дало бы ноль пришедших и
 * занизило бы всё, хотя люди там были.
 */

export interface ReportEvent {
  id: string;
  title: string;
  date: Date;
  status: string;
  postponedFrom: Date | null;
  statusNote: string;
  walkIns: number;
  category: { name: string };
  /** counts — запись резидента: сотрудники и дубли карточек в посещения резидентов не идут */
  registrations: Array<{ userId: string; status: string; attended: boolean | null; counts?: boolean; name?: string; walkIn?: boolean }>;
  guests: Array<{ status: string; attended: boolean | null; walkIn?: boolean }>;
}

export interface ReportRow {
  id: string;
  title: string;
  date: string;
  category: string;
  postponedFrom: string | null;
  residentsRegistered: number;
  residentsCame: number;
  guestsRegistered: number;
  guestsCame: number;
  /** Без записи: поимённые (резиденты и гости) и счётчик «ещё без имени» */
  walkIns: number;
  /** Из них резидентов клуба, внесённых поимённо */
  residentsWalkIn: number;
  /** Все пришедшие: резиденты + гости + без записи */
  total: number;
  /** Отмечали ли посещаемость. Нет — строка в средние и конверсию не идёт */
  marked: boolean;
  /** Пришли из записавшихся, %. Без отметок — null */
  conversion: number | null;
}

/** Резидент клуба в периоде — база для охвата: без бывших, сотрудников и дублей, с теми, кто в бот ещё не зашёл */
export interface BaseResident { id: string; name: string }

export interface AttendanceReport {
  from: string;
  to: string;
  held: number;
  marked: number;
  upcoming: number;
  residentVisits: number;
  guestVisits: number;
  walkIns: number;
  totalVisits: number;
  /** Посещений резидентов на мероприятие */
  avgResidents: number | null;
  /** Посещений всех (резиденты + гости + без записи) на мероприятие */
  avgAll: number | null;
  /** Пришли / записались × 100 по отмеченным мероприятиям */
  conversion: number | null;
  registered: number;
  cameRegistered: number;
  /** Разных резидентов, побывавших хотя бы раз */
  uniqueResidents: number;
  /** Резидентов в клубе за период — знаменатель охвата */
  residentsTotal: number;
  /** Уникальные из клуба ÷ все резиденты × 100 */
  coverage: number | null;
  /** Ни разу не пришли за период */
  inactive: number;
  inactiveList: BaseResident[];
  /** Посещений на одного пришедшего резидента */
  avgActivity: number | null;
  topResidents: Array<{ id: string; name: string; visits: number }>;
  mostVisited: { id: string; title: string; date: string; total: number } | null;
  /** Форматы — категории мероприятий: сколько провели, сколько пришло, в среднем */
  formats: Array<{ name: string; events: number; visits: number; avg: number }>;
  rows: ReportRow[];
  cancelled: Array<{ id: string; title: string; date: string; note: string }>;
  postponed: Array<{ id: string; title: string; from: string | null; to: string; note: string }>;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Период из запроса: дни по Москве включительно. Возвращает полуинтервал
 * [начало первого дня, начало дня после последнего) или текст ошибки.
 */
export function parsePeriod(from: string | null, to: string | null): { start: Date; end: Date; from: string; to: string } | { error: string } {
  const a = DAY.exec(from ?? ""), b = DAY.exec(to ?? "");
  if (!a || !b) return { error: "Укажите период: даты начала и конца" };
  const start = mskToUtc(+a[1], +a[2] - 1, +a[3], 0, 0);
  const end = mskToUtc(+b[1], +b[2] - 1, +b[3] + 1, 0, 0);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return { error: "Некорректная дата" };
  if (end <= start) return { error: "Конец периода раньше начала" };
  if (end.getTime() - start.getTime() > 367 * 86_400_000) return { error: "Период не больше года" };
  return { start, end, from: from!, to: to! };
}

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : null);
const avg = (sum: number, n: number) => (n > 0 ? Math.round((sum / n) * 10) / 10 : null);
const inRange = (d: Date | null, start: Date, end: Date) => !!d && d >= start && d < end;

export function buildAttendanceReport(
  events: ReportEvent[],
  period: { start: Date; end: Date; from: string; to: string },
  now: Date = new Date(),
  residents: BaseResident[] = []
): AttendanceReport {
  const { start, end } = period;
  const rows: ReportRow[] = [];
  const unique = new Set<string>();
  const visitsBy = new Map<string, { name: string; visits: number }>();
  // Ключ без регистра: «бизнес» и «Бизнес» в базе — один формат, заведённый дважды
  const formats = new Map<string, { name: string; events: number; visits: number }>();
  let upcoming = 0;

  const sorted = [...events].sort((x, y) => x.date.getTime() - y.date.getTime());
  for (const ev of sorted) {
    if (ev.status === "cancelled" || !inRange(ev.date, start, end)) continue;
    if (ev.date > now) { upcoming++; continue; }

    // Записавшиеся — основа конверсии; пришедшие без записи считаются отдельно
    const paidRegs = ev.registrations.filter(r => r.status === "paid");
    const regs = paidRegs.filter(r => !r.walkIn);
    const guests = ev.guests.filter(g => g.status === "paid" && !g.walkIn);
    const residentRegs = regs.filter(r => r.counts !== false);
    const residentsCame = residentRegs.filter(r => r.attended === true);
    const guestsCame = guests.filter(g => g.attended === true).length;
    const walkInResidents = paidRegs.filter(r => r.walkIn && r.counts !== false && r.attended !== false);
    const walkInNamed = paidRegs.filter(r => r.walkIn && r.attended !== false).length
      + ev.guests.filter(g => g.status === "paid" && g.walkIn && g.attended !== false).length;
    const walkIns = walkInNamed + ev.walkIns;
    // Посещения резидента — и по записи, и без неё
    for (const r of [...residentsCame, ...walkInResidents]) {
      unique.add(r.userId);
      const v = visitsBy.get(r.userId) ?? { name: r.name ?? "", visits: 0 };
      v.visits++;
      visitsBy.set(r.userId, v);
    }

    // Отметки по записавшимся — основа конверсии. Для средних хватает и счётчика
    // «без записи»: значит, на входе людей считали
    const marksTaken = regs.some(r => r.attended !== null) || guests.some(g => g.attended !== null);
    const marked = marksTaken || walkIns > 0;
    const registered = residentRegs.length + guests.length;
    rows.push({
      id: ev.id,
      title: ev.title,
      date: ev.date.toISOString(),
      category: ev.category.name,
      postponedFrom: ev.status === "postponed" && ev.postponedFrom ? ev.postponedFrom.toISOString() : null,
      residentsRegistered: residentRegs.length,
      residentsCame: residentsCame.length,
      guestsRegistered: guests.length,
      guestsCame,
      walkIns,
      residentsWalkIn: walkInResidents.length,
      total: residentsCame.length + guestsCame + walkIns,
      marked,
      conversion: marksTaken ? pct(residentsCame.length + guestsCame, registered) : null,
    });
  }

  for (const r of rows) {
    if (!r.marked) continue;
    const key = r.category.trim().toLowerCase().replace(/ё/g, "е");
    const f = formats.get(key) ?? { name: r.category.trim(), events: 0, visits: 0 };
    f.events++;
    f.visits += r.total;
    formats.set(key, f);
  }
  const base = new Set(residents.map(r => r.id));
  const reached = [...unique].filter(id => base.has(id)).length;
  const inactiveList = residents.filter(r => !unique.has(r.id)).sort((a, b) => a.name.localeCompare(b.name, "ru"));
  const residentVisits = rows.reduce((s, r) => s + r.residentsCame + r.residentsWalkIn, 0);
  const top = rows.filter(r => r.marked).sort((a, b) => b.total - a.total)[0];
  const markedCount = rows.filter(r => r.marked).length;

  const markedRows = rows.filter(r => r.marked);
  const sum = (list: ReportRow[], key: "residentsCame" | "guestsCame" | "walkIns" | "total") => list.reduce((s, r) => s + r[key], 0);
  const convRows = rows.filter(r => r.conversion !== null);
  const registered = convRows.reduce((s, r) => s + r.residentsRegistered + r.guestsRegistered, 0);
  const cameRegistered = convRows.reduce((s, r) => s + r.residentsCame + r.guestsCame, 0);

  return {
    from: period.from,
    to: period.to,
    held: rows.length,
    marked: markedRows.length,
    upcoming,
    residentVisits,
    guestVisits: sum(rows, "guestsCame"),
    walkIns: sum(rows, "walkIns"),
    totalVisits: sum(rows, "total"),
    avgResidents: avg(sum(markedRows, "residentsCame"), markedRows.length),
    avgAll: avg(sum(markedRows, "total"), markedRows.length),
    conversion: pct(cameRegistered, registered),
    registered,
    cameRegistered,
    uniqueResidents: unique.size,
    residentsTotal: residents.length,
    // Ничего не отмечено — охват неизвестен, а не ноль
    coverage: markedCount > 0 ? pct(reached, residents.length) : null,
    inactive: inactiveList.length,
    inactiveList,
    avgActivity: avg(residentVisits, unique.size),
    topResidents: [...visitsBy.entries()]
      .map(([id, v]) => ({ id, name: v.name, visits: v.visits }))
      .sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name, "ru"))
      .slice(0, 5),
    mostVisited: top && top.total > 0 ? { id: top.id, title: top.title, date: top.date, total: top.total } : null,
    formats: [...formats.values()]
      .map(f => ({ name: f.name, events: f.events, visits: f.visits, avg: Math.round((f.visits / f.events) * 10) / 10 }))
      .sort((a, b) => b.visits - a.visits || b.avg - a.avg),
    rows,
    cancelled: sorted
      .filter(ev => ev.status === "cancelled" && inRange(ev.date, start, end))
      .map(ev => ({ id: ev.id, title: ev.title, date: ev.date.toISOString(), note: ev.statusNote })),
    // Перенос попадает в период, если в него приходится старая или новая дата
    postponed: sorted
      .filter(ev => ev.status === "postponed" && (inRange(ev.date, start, end) || inRange(ev.postponedFrom, start, end)))
      .map(ev => ({ id: ev.id, title: ev.title, from: ev.postponedFrom?.toISOString() ?? null, to: ev.date.toISOString(), note: ev.statusNote })),
  };
}

/**
 * Период для сравнения: календарный месяц сравниваем с прошлым месяцем,
 * произвольный отрезок — с отрезком той же длины прямо перед ним.
 */
export function previousPeriod(p: { start: Date; end: Date; from: string; to: string }) {
  const [fy, fm, fd] = p.from.split("-").map(Number);
  const [ty, tm, td] = p.to.split("-").map(Number);
  const lastDay = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  if (fd === 1 && fy === ty && fm === tm && td === lastDay) {
    const first = new Date(Date.UTC(fy, fm - 2, 1));
    const last = new Date(Date.UTC(fy, fm - 1, 0));
    return parsePeriod(iso(first), iso(last));
  }
  const days = Math.round((p.end.getTime() - p.start.getTime()) / 86_400_000);
  const startDay = new Date(Date.UTC(fy, fm - 1, fd));
  const to = new Date(startDay.getTime() - 86_400_000);
  const from = new Date(startDay.getTime() - days * 86_400_000);
  return parsePeriod(iso(from), iso(to));
}

/** Изменение к прошлому периоду, %. Прошлый ноль — сравнивать не с чем */
export function changePct(current: number, previous: number): number | null {
  return previous > 0 ? Math.round(((current - previous) / previous) * 100) : null;
}
