import * as XLSX from "xlsx";
import { prisma } from "../prisma";
import { mskParts } from "../msk";

/**
 * Кто на что ходит: история мероприятий по каждому человеку.
 *
 * По каждому резиденту (и гостю, если его можно узнать по телефону или
 * имени) — сколько раз пришёл, на какие типы мероприятий, сколько раз
 * записался и не пришёл, сколько раз пришёл без записи. Так видно и вкусы
 * («Вася — 10 бизнес-мероприятий и 2 развлекательных»), и привычки (кто
 * часто приходит, не записавшись).
 *
 * Тип мероприятия выводится из названия категории: категорий в базе много,
 * часть заведена дважды («Спорт» и «спорт», «Вечеринка» и «Вчечеринка»), а для
 * вкусов нужны крупные группы. Сами категории тоже видны — в Excel по столбцу.
 *
 * Учитываются проведённые мероприятия: не отменённые и уже начавшиеся.
 * Перенесённые из таблицы 2025–2026 входят: «пришёл» у них из списков.
 * Сотрудники не учитываются. Телефоны и ники в выгрузку не попадают —
 * её можно спокойно отдать ИИ для разбора.
 */

import { eventKind, KIND_LABEL, KINDS, type EventKind } from "./event-kinds";
export { eventKind, KIND_LABEL, KINDS, type EventKind };

/** «Бизнес завтрак», «бизнес-завтрак» — одна категория */
const categoryKey = (c: string) => c.trim().toLowerCase().replace(/ё/g, "е").replace(/[\s\-–—_]+/g, " ");

export type Way = "запись" | "без записи";
export type Outcome = "был" | "не пришёл" | "не отмечено" | "ждал подтверждения";

export interface PersonVisit {
  date: string;
  title: string;
  category: string;
  kind: EventKind;
  way: Way;
  outcome: Outcome;
}

export interface PersonSummary {
  key: string;
  userId: string | null;
  name: string;
  guest: boolean;
  /** Записывался (подтверждённые и ждавшие подтверждения) */
  registered: number;
  /** Пришёл всего — по записи и без */
  came: number;
  /** Пришёл без записи */
  walkIns: number;
  /** Записался и не пришёл (отметка «не пришёл») */
  noShows: number;
  /** Записан, но отметки нет — посещение неизвестно */
  unmarked: number;
  /** Посещения по типам */
  byKind: Record<EventKind, number>;
  /** Посещения по категориям: ключ — название категории */
  byCategory: Record<string, number>;
  /** Чаще всего ходит: до двух категорий */
  favorite: string;
  lastVisit: string | null;
  visits: PersonVisit[];
}

export interface PeopleEventsReport {
  from: string;
  to: string;
  events: number;
  categories: string[];
  people: PersonSummary[];
  /** Пришли без записи, но без имени — по людям не разложить */
  anonymousWalkIns: number;
}

const iso = (d: Date) => {
  const p = mskParts(d);
  return `${p.year}-${String(p.month + 1).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
};
const full = (p: { firstName: string; lastName: string | null }) => `${p.firstName} ${p.lastName ?? ""}`.trim();
const nameKey = (s: string) => s.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();

function outcomeOf(status: string, attended: boolean | null): Outcome {
  if (attended === true) return "был";
  if (status !== "paid") return "ждал подтверждения";
  return attended === false ? "не пришёл" : "не отмечено";
}

/**
 * Отчёт за период [since, until). userId — только этот резидент (карточка).
 */
export async function loadPeopleEvents(opts: { since: Date; until: Date; now?: Date; userId?: string }): Promise<PeopleEventsReport> {
  const now = opts.now ?? new Date();
  const until = opts.until > now ? now : opts.until;
  const events = await prisma.event.findMany({
    where: {
      date: { gte: opts.since, lt: until },
      status: { not: "cancelled" },
      ...(opts.userId ? { registrations: { some: { userId: opts.userId } } } : {}),
    },
    orderBy: { date: "asc" },
    select: {
      id: true, title: true, date: true, walkIns: true,
      category: { select: { name: true } },
      registrations: {
        where: { status: { in: ["paid", "pending"] }, ...(opts.userId ? { userId: opts.userId } : {}) },
        select: { status: true, attended: true, walkIn: true, userId: true, user: { select: { firstName: true, lastName: true, isStaff: true } } },
      },
      guests: opts.userId ? false : {
        where: { status: { in: ["paid", "pending"] } },
        select: { status: true, attended: true, walkIn: true, firstName: true, lastName: true, phoneDigits: true },
      },
    },
  });

  // Категории: одно написание на ключ — первое встретившееся с заглавной буквы
  const catName = new Map<string, string>();
  for (const e of events) {
    const k = categoryKey(e.category.name);
    const cur = catName.get(k);
    const name = e.category.name.trim();
    if (!cur || (cur[0] === cur[0].toLowerCase() && name[0] === name[0].toUpperCase())) catName.set(k, name);
  }

  const people = new Map<string, PersonSummary>();
  const person = (key: string, name: string, userId: string | null, guest: boolean) => {
    let p = people.get(key);
    if (!p) {
      p = { key, userId, name, guest, registered: 0, came: 0, walkIns: 0, noShows: 0, unmarked: 0,
        byKind: { business: 0, sport: 0, leisure: 0, other: 0 }, byCategory: {}, favorite: "", lastVisit: null, visits: [] };
      people.set(key, p);
    }
    return p;
  };
  const add = (p: PersonSummary, e: (typeof events)[number], r: { status: string; attended: boolean | null; walkIn: boolean }) => {
    const category = catName.get(categoryKey(e.category.name)) ?? e.category.name;
    const kind = eventKind(category);
    const outcome = outcomeOf(r.status, r.attended);
    const date = iso(e.date);
    p.visits.push({ date, title: e.title, category, kind, way: r.walkIn ? "без записи" : "запись", outcome });
    if (r.walkIn) { if (r.attended !== false) p.walkIns++; }
    else p.registered++;
    if (outcome === "был") {
      p.came++;
      p.byKind[kind]++;
      p.byCategory[category] = (p.byCategory[category] ?? 0) + 1;
      if (!p.lastVisit || date > p.lastVisit) p.lastVisit = date;
    } else if (outcome === "не пришёл" && !r.walkIn) p.noShows++;
    else if (outcome === "не отмечено") p.unmarked++;
  };

  let anonymousWalkIns = 0;
  for (const e of events) {
    anonymousWalkIns += e.walkIns;
    for (const r of e.registrations) {
      if (r.user.isStaff) continue;
      add(person(`u:${r.userId}`, full(r.user), r.userId, false), e, r);
    }
    for (const g of e.guests ?? []) {
      // Гость узнаётся по телефону, иначе по имени: двух разных «Иванов» без
      // фамилии и телефона склеить можно — это честно помечено как гость
      const key = g.phoneDigits ? `g:${g.phoneDigits}` : `g:${nameKey(full(g))}`;
      add(person(key, `${full(g)} (гость)`, null, true), e, g);
    }
  }

  for (const p of people.values()) {
    p.favorite = Object.entries(p.byCategory).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ru"))
      .slice(0, 2).map(([c, n]) => `${c} ${n}`).join(", ");
  }

  const p0 = mskParts(opts.since), p1 = mskParts(new Date(until.getTime() - 1));
  const day = (p: ReturnType<typeof mskParts>) => `${p.year}-${String(p.month + 1).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
  return {
    from: day(p0), to: day(p1),
    events: events.length,
    categories: [...new Set(catName.values())].sort((a, b) => a.localeCompare(b, "ru")),
    people: [...people.values()].sort((a, b) => b.came - a.came || b.registered - a.registered || a.name.localeCompare(b.name, "ru")),
    anonymousWalkIns,
  };
}

/** Короткая сводка для экрана — без истории по каждому */
export const summaryOnly = (r: PeopleEventsReport) => ({
  ...r,
  people: r.people.map(p => { const rest: Partial<PersonSummary> = { ...p }; delete rest.visits; return rest as Omit<PersonSummary, "visits">; }),
});

/**
 * Excel: «По людям» — строка на человека, типы и категории столбцами;
 * «Все посещения» — строка на каждую запись или приход. Удобно отдать ИИ:
 * без телефонов и ников, с понятными заголовками
 */
export function peopleEventsWorkbook(r: PeopleEventsReport): Uint8Array {
  const head = [
    "Человек", "Кто", "Записывался", "Пришёл всего", "Из них без записи", "Записался и не пришёл", "Записан, нет отметки",
    ...KINDS.map(k => `${KIND_LABEL[k]}: пришёл`), "Чаще всего", "Последнее посещение",
    ...r.categories.map(c => `Категория «${c}»: пришёл`),
  ];
  const rows = r.people.map(p => [
    p.name, p.guest ? "гость" : "резидент", p.registered, p.came, p.walkIns, p.noShows, p.unmarked,
    ...KINDS.map(k => p.byKind[k]), p.favorite, p.lastVisit ?? "",
    ...r.categories.map(c => p.byCategory[c] ?? 0),
  ]);
  const intro = [
    [`Мероприятия по людям · ${r.from} — ${r.to} (МСК)`],
    [`Мероприятий: ${r.events}. Людей: ${r.people.length}. Пришли без записи без имени (не разложить по людям): ${r.anonymousWalkIns}.`],
    ["«Пришёл» — отметка «был» (у перенесённых из таблицы — по спискам). «Записан, нет отметки» — посещение неизвестно. Тип мероприятия — по названию категории."],
    [],
  ];
  const sheet1 = XLSX.utils.aoa_to_sheet([...intro, head, ...rows]);
  sheet1["!cols"] = head.map((h, i) => ({ wch: i === 0 ? 28 : Math.min(30, Math.max(10, h.length + 2)) }));
  sheet1["!autofilter"] = { ref: XLSX.utils.encode_range({ r: intro.length, c: 0 }, { r: intro.length + rows.length, c: head.length - 1 }) };

  const head2 = ["Человек", "Кто", "Дата", "Мероприятие", "Категория", "Тип", "Как попал", "Итог"];
  const rows2 = r.people.flatMap(p => p.visits.map(v => [p.name, p.guest ? "гость" : "резидент", v.date, v.title, v.category, KIND_LABEL[v.kind], v.way, v.outcome]))
    .sort((a, b) => String(a[2]).localeCompare(String(b[2])) || String(a[0]).localeCompare(String(b[0]), "ru"));
  const sheet2 = XLSX.utils.aoa_to_sheet([head2, ...rows2]);
  sheet2["!cols"] = [{ wch: 28 }, { wch: 10 }, { wch: 12 }, { wch: 40 }, { wch: 20 }, { wch: 10 }, { wch: 12 }, { wch: 18 }];
  sheet2["!autofilter"] = { ref: XLSX.utils.encode_range({ r: 0, c: 0 }, { r: rows2.length, c: head2.length - 1 }) };

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet1, "По людям");
  XLSX.utils.book_append_sheet(wb, sheet2, "Все посещения");
  return new Uint8Array(XLSX.write(wb, { bookType: "xlsx", type: "array" }));
}
