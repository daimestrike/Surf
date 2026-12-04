import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";
import { prisma } from "./prisma";
import { dbPath } from "./backup";
import { nameKey } from "./import-parse";
import {
  parseArchiveWorkbook, bestTitle, guessCategory, notAnEvent, matchResident, titleStems, guestName, isArchiveYear,
  type ArchiveCandidate, type ArchiveResident, type ArchiveYear,
} from "./archive-2025";

/**
 * Перенос 2025 и 2026 годов: предпросмотр, отметки при просмотре, перенос и откат.
 * Годы независимы: свои отметки (ключи q2025:… и q2026:…), свой журнал
 * переноса, «Откатить» убирает только свой год.
 *
 * Таблица лежит на сервере рядом с базой. Предпросмотр каждый раз собирается
 * заново из таблицы и текущих карточек, а поверх кладутся отметки, которые
 * сделали в панели («этого не переносить», «это резидент такой-то»). Кнопка
 * «Перенести» записывает мероприятия и людей; повторное нажатие сначала
 * убирает прошлый перенос — так правки после переноса подхватываются целиком.
 * Всё созданное записано в журнал, по нему же работает «Откатить».
 */

export const archiveActor = (year: ArchiveYear) => `Перенос ${year}`;
const DAY = 86_400_000;
const mskDate = (d: Date) => new Date(d.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);
const days = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / DAY);
const keyOf = (c: ArchiveCandidate, year: ArchiveYear) => `q${year}:${c.refs[0]}`;
/** Год по ключу отметки: «q2026:Записи QB!AY1|…» → 2026 */
export const yearOfKey = (key: string): ArchiveYear | null => { const y = /^q(\d{4}):/.exec(key)?.[1]; return isArchiveYear(y) ? (Number(y) as ArchiveYear) : null; };
/** Журнал переноса: у 2025 — «applied», как было до 2026 года */
const appliedKey = (year: ArchiveYear) => (year === 2025 ? "applied" : `applied:${year}`);
/**
 * С какого дня мероприятия уже ведут в панели: таблица после этого — не
 * основной источник, по умолчанию не переносим, чтобы не задвоить
 */
const PANEL_SINCE: Partial<Record<ArchiveYear, string>> = { 2026: "2026-09-01" };

/** Таблица «Календарь мероприятий Q» на сервере: data/archive-2025/source.xlsx */
export function archiveSourcePath(): string {
  const dir = path.join(path.dirname(dbPath()), "archive-2025");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return path.join(dir, "source.xlsx");
}

export interface PreviewEvent {
  key: string;
  include: boolean;
  date: string;
  time: string;
  title: string;
  category: string;
  /** Уже заведённое в панели мероприятие, к которому добавятся люди */
  linkId: string;
  linkLabel: string;
  /** Почему не переносится по умолчанию или что проверить */
  check: string;
  titles: string;
  sources: string;
  cells: string;
  residents: number;
  guests: number;
  skipped: number;
  /** Есть ли отметки, сделанные руками */
  edited: boolean;
}

export interface PreviewPerson {
  key: string;
  eventKey: string;
  include: boolean;
  as: "resident" | "guest";
  name: string;
  raw: string;
  residentId: string;
  residentLabel: string;
  /** точно / похоже / проверить / нет */
  match: string;
  why: string;
  note: string;
  cell: string;
  /** Стоит посмотреть: совпало неуверенно или в ячейке «?» */
  check: boolean;
  edited: boolean;
  /** Отмечен «пришёл» на листе «Посещения» */
  attended: boolean;
}

export interface PanelEvent { id: string; title: string; date: string; category: string; people: number }

export interface AppliedLog {
  at: string;
  by: string;
  backup: string;
  events: string[];
  registrations: string[];
  guests: string[];
  /** Заведённые раньше мероприятия, которым перенос поставил archiveKey */
  linked: string[];
  counts: { events: number; linked: number; residents: number; guests: number };
}

export interface ArchivePreview {
  year: ArchiveYear;
  available: boolean;
  events: PreviewEvent[];
  people: PreviewPerson[];
  skipped: Array<{ cell: string; text: string; why: string }>;
  panelEvents: PanelEvent[];
  categories: string[];
  applied: AppliedLog | null;
  /** Отметки изменены после переноса — перенос стоит повторить */
  changedSinceApply: boolean;
}

/** Слова, общие для многих мероприятий: по ним одним мероприятия разных дней не связываем */
const COMMON = new Set(["экску", "завтр", "падел", "турни", "веби", "масте", "мафия", "рыбал", "ужин", "игра", "новог", "новый", "трени", "встре", "семин", "кругл", "стол", "марке", "сесси"]);

/**
 * Мероприятия из таблицы, которые уже заведены в панели (фотоотчёт, анонс).
 * Тот же день и общее слово в названии — оно самое. Иначе — в пределах двух с
 * половиной месяцев и общее особое слово («Эниостиль», «рождения»): скорее
 * всего оно же с ошибкой в дате («ДР КВАНТУМ» 11.10 в таблице и 10.11 в
 * панели) — связываем с пометкой «проверить». Каждое мероприятие панели
 * достаётся одному кандидату: сначала совпавшим по дню, потом ближайшему
 */
const norm = (t: string) => t.toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9]+/g, " ").trim();

export function panelTwins(list: ArchiveCandidate[], panel: PanelEvent[]): Map<ArchiveCandidate, { event: PanelEvent; note: string }> {
  const out = new Map<ArchiveCandidate, { event: PanelEvent; note: string }>();
  const taken = new Set<string>();
  const stemsOf = new Map(list.map(c => [c, titleStems(c.titles.join(" "))]));
  const shared = (c: ArchiveCandidate, e: PanelEvent, special: boolean) =>
    // Год в названии («Маркетинг 2026» и «Новый год 2026») — не особое слово
    [...titleStems(e.title)].some(s => stemsOf.get(c)!.has(s) && (!special || (!COMMON.has(s) && !/^\d+$/.test(s))));
  for (const c of list) {
    if (!c.date) continue;
    let same = panel.filter(e => e.date === c.date && !taken.has(e.id) && shared(c, e, false));
    // Два похожих в один день («Сессия» и «Сессия по маркетингу») — берём то, что названо так же
    if (same.length > 1) same = same.filter(e => c.titles.some(t => norm(t) === norm(e.title)));
    if (same.length === 1) { out.set(c, { event: same[0], note: "" }); taken.add(same[0].id); }
  }
  const pairs = list.filter(c => c.date && !out.has(c)).flatMap(c => panel
    .filter(e => !taken.has(e.id) && Math.abs(days(e.date, c.date!)) <= 75 && shared(c, e, true))
    .map(e => ({ c, e, gap: Math.abs(days(e.date, c.date!)) })))
    .sort((a, b) => a.gap - b.gap);
  for (const { c, e } of pairs) {
    if (out.has(c) || taken.has(e.id)) continue;
    out.set(c, { event: e, note: e.date === c.date ? "проверить: в этот день в панели несколько похожих" : `проверить: в панели ${e.date}, в таблице ${c.date}` });
    taken.add(e.id);
  }
  return out;
}

type EventEdit = Partial<Pick<PreviewEvent, "include" | "date" | "time" | "title" | "category" | "linkId">>;
type PersonEdit = Partial<Pick<PreviewPerson, "include" | "as" | "residentId">>;

async function readReview(year: ArchiveYear) {
  const rows = await prisma.archiveReview.findMany();
  const events = new Map<string, EventEdit>(), people = new Map<string, PersonEdit>();
  let applied: AppliedLog | null = null;
  let lastEdit = 0;
  for (const r of rows) {
    const data = JSON.parse(r.data);
    if (r.key === appliedKey(year)) applied = data;
    else if (yearOfKey(r.key.slice(2)) !== year) continue;
    else if (r.key.startsWith("e:")) { events.set(r.key.slice(2), data); lastEdit = Math.max(lastEdit, r.updatedAt.getTime()); }
    else if (r.key.startsWith("p:")) { people.set(r.key.slice(2), data); lastEdit = Math.max(lastEdit, r.updatedAt.getTime()); }
  }
  return { events, people, applied, lastEdit };
}

/** Кто есть в базе: все не сотрудники, включая вышедших. Две карточки на одно имя — берём действующую */
async function loadResidents() {
  const users = await prisma.user.findMany({ where: { isStaff: false, isDuplicate: false },
    select: { id: true, firstName: true, lastName: true, stage: true, telegramId: true, username: true, phone: true, bizField: true, createdAt: true } });
  const rank = (u: typeof users[number]) => [u.stage === "left" ? 1 : 0, u.telegramId ? 0 : 1, u.createdAt.getTime()];
  const byKey = new Map<string, typeof users>();
  for (const u of users) {
    const k = nameKey(`${u.firstName} ${u.lastName ?? ""}`);
    byKey.set(k, [...(byKey.get(k) ?? []), u]);
  }
  const twinCards = new Map<string, number>();
  const matchable: ArchiveResident[] = [...byKey.values()].map(list => {
    const best = [...list].sort((a, b) => { const x = rank(a), y = rank(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; })[0];
    if (list.length > 1) twinCards.set(best.id, list.length);
    return best;
  });
  return { users, matchable, twinCards };
}

const label = (u: { firstName: string; lastName: string | null; stage?: string }) =>
  `${u.firstName} ${u.lastName ?? ""}`.trim() + (u.stage === "left" ? " (вышел)" : "");

/** Предпросмотр: таблица + карточки + отметки из панели */
export async function buildArchivePreview(year: ArchiveYear = 2025, buffer?: Buffer): Promise<ArchivePreview> {
  const file = archiveSourcePath();
  const review = await readReview(year);
  const empty = { year, events: [], people: [], skipped: [], panelEvents: [], categories: [], applied: review.applied, changedSinceApply: false };
  if (!buffer && !existsSync(file)) return { available: false, ...empty };
  const { candidates, skipped } = parseArchiveWorkbook(buffer ?? readFileSync(file), year);

  const created = new Set(review.applied?.events ?? []);
  const [{ users, matchable, twinCards }, events, categories] = await Promise.all([
    loadResidents(),
    prisma.event.findMany({ where: { date: { gte: new Date(`${year}-01-01T00:00:00+03:00`), lt: new Date(`${year + 1}-01-01T00:00:00+03:00`) } },
      include: { category: true, _count: { select: { registrations: true, guests: true } } } }),
    prisma.eventCategory.findMany({ orderBy: { name: "asc" } }),
  ]);
  const userById = new Map(users.map(u => [u.id, u]));
  // Созданное прошлым переносом — не «уже заведённое в панели»: иначе таблица связалась бы сама с собой
  const panel: PanelEvent[] = events.filter(e => !created.has(e.id)).map(e => ({ id: e.id, title: e.title, date: mskDate(e.date),
    category: e.category.name, people: e._count.registrations + e._count.guests }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const panelById = new Map(panel.map(e => [e.id, e]));
  const twins = panelTwins(candidates, panel);
  // Одно мероприятие в двух листах с датами через день («Маркетинг» 27 и 28 января) — проверить, не дубль ли
  // Падел — тренировка в пятницу и турнир в субботу: разные мероприятия
  const special = new Map(candidates.map(c => [c, [...titleStems(c.titles.join(" "))].filter(x => !/^\d+$/.test(x) && !["падел", "трени", "турни"].includes(x))]));
  const nextDoor = (c: ArchiveCandidate) => candidates.filter(o => o !== c && o.date && c.date && Math.abs(days(o.date, c.date)) === 1
    && special.get(o)!.some(x => special.get(c)!.includes(x))).map(o => `рядом «${bestTitle(o)}» ${o.date} — не одно ли это мероприятие?`);

  const outEvents: PreviewEvent[] = [];
  const outPeople: PreviewPerson[] = [];
  const since = PANEL_SINCE[year];
  for (const c of candidates) {
    const key = keyOf(c, year);
    const title = bestTitle(c);
    const twin = twins.get(c);
    const skip = notAnEvent(title);
    const reasonNo = !c.date ? "нет даты — впишите, иначе не переносится" : c.off ? c.off : skip ? skip
      : since && c.date >= since ? `с ${Number(since.slice(8))}.${since.slice(5, 7)} мероприятия ведут в панели — проверьте, нет ли там уже этого`
      : !c.people.length ? (c.sources.every(x => x === "Календарь") ? "только в календаре, списка людей нет" : "в таблице нет списка людей") : "";
    // Есть отметки «Посещений» — резиденты из списка без отметки, скорее всего, не пришли
    const visits = c.people.some(p => p.attended);

    // Один человек мог попасть в списки двух листов — оставляем одну запись
    const seen = new Map<string, { person: PreviewPerson; doubtful: string; sure: boolean; edit: PersonEdit }>();
    for (const p of c.people) {
      const m = p.companion ? { resident: null, level: null, hint: "спутник резидента" } : matchResident(p.name, matchable);
      const sure = m.level === "точно" || m.level === "похоже";
      const dedupe = sure && m.resident ? `r:${m.resident.id}` : `n:${nameKey(p.name)}`;
      const prev = seen.get(dedupe);
      if (prev) {
        prev.person.note = [...new Set([prev.person.note, p.note].filter(Boolean))].join("; ");
        prev.person.cell = `${prev.person.cell}, ${p.cell}`;
        if (p.attended) prev.person.attended = true;
        continue;
      }
      const pkey = `${key}|${p.cell}|${nameKey(p.name)}`;
      const edit = review.people.get(pkey) ?? {};
      const residentId = edit.residentId ?? (m.resident?.id ?? "");
      const resident = residentId ? userById.get(residentId) : undefined;
      const person: PreviewPerson = {
        key: pkey, eventKey: key,
        include: true,
        as: edit.as ?? (sure ? "resident" : "guest"),
        name: p.name, raw: p.raw,
        residentId: resident ? residentId : "",
        residentLabel: resident ? label(resident) : "",
        match: m.level ?? (m.hint ? "нет" : ""),
        why: [p.doubtful, m.hint, m.resident && twinCards.has(m.resident.id) ? `в панели ${twinCards.get(m.resident.id)} карточки с этим именем — выбрана действующая` : ""].filter(Boolean).join("; "),
        note: p.note, cell: p.cell,
        check: !!p.doubtful || m.level === "проверить" || (!m.level && !!m.hint && !p.companion),
        edited: Object.keys(edit).length > 0,
        attended: !!p.attended,
      };
      // «Резидент» без карточки перенести нельзя — тогда гость
      if (person.as === "resident" && !person.residentId) person.as = "guest";
      seen.set(dedupe, { person, doubtful: p.doubtful, sure, edit });
      outPeople.push(person);
    }
    for (const { person, doubtful, sure, edit } of seen.values()) {
      const unmarked = visits && sure && !person.attended;
      if (unmarked) person.why = ["в «Посещениях» не отмечен", person.why].filter(Boolean).join("; ");
      // Отметка «пришёл» главнее «?» в списке записи
      person.include = edit.include ?? (person.attended || (!doubtful && !unmarked));
    }
    const mine = [...seen.values()].map(x => x.person);

    const edit = review.events.get(key) ?? {};
    const linkId = edit.linkId !== undefined ? edit.linkId : twin?.event.id ?? "";
    const link = linkId ? panelById.get(linkId) : undefined;
    const date = edit.date ?? c.date ?? "";
    outEvents.push({
      key,
      include: (edit.include ?? !reasonNo) && !!date,
      date, time: edit.time ?? c.time ?? "",
      title: edit.title ?? title,
      category: edit.category ?? guessCategory(title),
      linkId: link ? linkId : "",
      linkLabel: link ? `${link.date} ${link.title} (${link.category}, людей: ${link.people})` : "",
      check: [...new Set([reasonNo, twin && linkId === twin.event.id ? twin.note : "",
        link && link.people ? `в панели у мероприятия уже ${link.people} чел. — резиденты не задвоятся, гостей проверьте` : "",
        ...nextDoor(c),
        // «нет даты» уже сказано выше
        ...c.notes.filter(n => !(c.date === null && /^в таблице нет даты — впишите/.test(n)))])].filter(Boolean).join("; "),
      titles: c.titles.join(" | "), sources: c.sources.join(", "), cells: c.refs.join(", "),
      residents: mine.filter(p => p.include && p.as === "resident").length,
      guests: mine.filter(p => p.include && p.as === "guest").length,
      skipped: mine.filter(p => !p.include).length,
      edited: Object.keys(edit).length > 0,
    });
  }

  return {
    year, available: true, events: outEvents, people: outPeople, skipped, panelEvents: panel,
    categories: categories.map(c => c.name), applied: review.applied,
    changedSinceApply: !!review.applied && review.lastEdit > Date.parse(review.applied.at),
  };
}

// ─── Отметки ─────────────────────────────────────────────────────────────────

/** Сохранить отметку. Поля проверяются: в базу попадёт только то, что понимает перенос */
export async function saveArchiveEdit(kind: "event" | "person", key: string, patch: Record<string, unknown>, actor: string): Promise<void> {
  if (!key || key.length > 400) throw new ArchiveError("Не указано, что меняем");
  const year = yearOfKey(key);
  if (!year) throw new ArchiveError("Не указано, что меняем");
  const clean: Record<string, unknown> = {};
  if ("include" in patch) clean.include = !!patch.include;
  if (kind === "event") {
    if ("date" in patch) {
      const d = String(patch.date ?? "");
      if (d && !new RegExp(`^${year}-\\d{2}-\\d{2}$`).test(d)) throw new ArchiveError(`Дата — день ${year} года`);
      clean.date = d;
    }
    if ("time" in patch) {
      const t = String(patch.time ?? "");
      if (t && !/^\d{2}:\d{2}$/.test(t)) throw new ArchiveError("Время — ЧЧ:ММ");
      clean.time = t;
    }
    if ("title" in patch) {
      const t = String(patch.title ?? "").trim();
      if (!t || t.length > 160) throw new ArchiveError("Название — от 1 до 160 символов");
      clean.title = t;
    }
    if ("category" in patch) {
      const c = String(patch.category ?? "").trim();
      if (!c || c.length > 60) throw new ArchiveError("Укажите категорию");
      clean.category = c;
    }
    if ("linkId" in patch) {
      const id = String(patch.linkId ?? "");
      if (id && !(await prisma.event.findUnique({ where: { id }, select: { id: true } }))) throw new ArchiveError("Мероприятие в панели не найдено");
      clean.linkId = id;
    }
  } else {
    if ("as" in patch) {
      if (patch.as !== "resident" && patch.as !== "guest") throw new ArchiveError("Резидент или гость");
      clean.as = patch.as;
    }
    if ("residentId" in patch) {
      const id = String(patch.residentId ?? "");
      if (id && !(await prisma.user.findUnique({ where: { id }, select: { id: true } }))) throw new ArchiveError("Резидент не найден");
      clean.residentId = id;
    }
  }
  const dbKey = `${kind === "event" ? "e" : "p"}:${key}`;
  const prev = await prisma.archiveReview.findUnique({ where: { key: dbKey } });
  const data = JSON.stringify({ ...(prev ? JSON.parse(prev.data) : {}), ...clean });
  await prisma.archiveReview.upsert({ where: { key: dbKey }, create: { key: dbKey, data, updatedBy: actor }, update: { data, updatedBy: actor } });
}

/** Вернуть строку к тому, как её разобрал скрипт */
export async function resetArchiveEdit(kind: "event" | "person", key: string): Promise<void> {
  await prisma.archiveReview.deleteMany({ where: { key: `${kind === "event" ? "e" : "p"}:${key}` } });
}

export class ArchiveError extends Error {}

// ─── Перенос и откат ─────────────────────────────────────────────────────────

/** Копия базы перед переносом — рядом с ней, в archive-2025/ */
async function backupBeforeApply(): Promise<string> {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 23);
  const file = path.join(path.dirname(archiveSourcePath()), `before-apply-${stamp}.db`);
  await prisma.$executeRawUnsafe(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  return file;
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

async function undo(tx: Tx, log: AppliedLog) {
  await tx.eventRegistration.deleteMany({ where: { id: { in: log.registrations } } });
  await tx.eventGuest.deleteMany({ where: { id: { in: log.guests } } });
  // Созданные переносом мероприятия: если к ним успели что-то добавить руками — это тоже уходит
  await tx.eventRegistration.deleteMany({ where: { eventId: { in: log.events } } });
  await tx.eventNote.deleteMany({ where: { eventId: { in: log.events } } });
  await tx.eventPhoto.deleteMany({ where: { eventId: { in: log.events } } });
  await tx.event.deleteMany({ where: { id: { in: log.events } } });
  await tx.event.updateMany({ where: { id: { in: log.linked } }, data: { archiveKey: null } });
}

/**
 * Перенести по текущим отметкам. Если перенос уже был — сначала он убирается,
 * потом записывается заново: так правки после переноса подхватываются целиком,
 * без дублей
 */
let running = false;

export async function applyArchive(actor: string, year: ArchiveYear = 2025): Promise<AppliedLog> {
  // Двойное нажатие или двое одновременно: второй перенос ждать не будет
  if (running) throw new ArchiveError("Перенос уже идёт — подождите минуту");
  running = true;
  try { return await applyOnce(actor, year); } finally { running = false; }
}

async function applyOnce(actor: string, year: ArchiveYear): Promise<AppliedLog> {
  const preview = await buildArchivePreview(year);
  if (!preview.available) throw new ArchiveError("Таблица мероприятий не загружена на сервер");
  const backup = await backupBeforeApply();
  const peopleBy = new Map<string, PreviewPerson[]>();
  for (const p of preview.people) peopleBy.set(p.eventKey, [...(peopleBy.get(p.eventKey) ?? []), p]);

  return prisma.$transaction(async tx => {
    const prev = await tx.archiveReview.findUnique({ where: { key: appliedKey(year) } });
    if (prev) await undo(tx, JSON.parse(prev.data));

    const log: AppliedLog = { at: new Date().toISOString(), by: actor, backup: path.basename(backup), events: [], registrations: [], guests: [], linked: [],
      counts: { events: 0, linked: 0, residents: 0, guests: 0 } };
    const categoryIds = new Map<string, string>();
    const categoryId = async (name: string) => {
      if (!categoryIds.has(name)) {
        const c = await tx.eventCategory.upsert({ where: { name }, create: { name }, update: {} });
        categoryIds.set(name, c.id);
      }
      return categoryIds.get(name)!;
    };

    for (const e of preview.events) {
      if (!e.include || !e.date) continue;
      const people = (peopleBy.get(e.key) ?? []).filter(p => p.include);
      const at = new Date(`${e.date}T${e.time || "19:00"}:00+03:00`);
      let eventId = e.linkId;
      let when = at;
      if (eventId) {
        const linked = await tx.event.update({ where: { id: eventId }, data: { archiveKey: e.key }, select: { date: true } });
        when = linked.date;
        log.linked.push(eventId);
        log.counts.linked++;
      } else {
        const created = await tx.event.create({ data: {
          title: e.title, categoryId: await categoryId(e.category), date: at,
          description: `Перенесено из таблицы мероприятий ${year} года (${e.sources}).`,
          isActive: true, showInBot: false, status: "active", archiveKey: e.key,
        } });
        eventId = created.id;
        log.events.push(eventId);
        log.counts.events++;
      }
      const taken = new Set((await tx.eventRegistration.findMany({ where: { eventId }, select: { userId: true } })).map(r => r.userId));
      for (const p of people) {
        // Деньги не переносим: сумма 0, иначе выручка посчиталась бы по цене мероприятия
        if (p.as === "resident" && p.residentId) {
          if (taken.has(p.residentId)) continue;
          taken.add(p.residentId);
          const r = await tx.eventRegistration.create({ data: { userId: p.residentId, eventId, status: "paid", attended: true, paidAmount: 0, createdAt: when } });
          log.registrations.push(r.id);
          log.counts.residents++;
        } else {
          const n = guestName(p.name);
          const g = await tx.eventGuest.create({ data: {
            eventId, firstName: n.firstName.slice(0, 80), lastName: n.lastName?.slice(0, 80) ?? null,
            note: [`из таблицы ${year}`, p.attended ? "отмечен в «Посещениях»" : "", p.raw !== p.name ? `записано: «${p.raw}»` : "", p.note].filter(Boolean).join("; ").slice(0, 500),
            status: "paid", attended: true, paidAmount: 0, addedBy: archiveActor(year), createdAt: when,
          } });
          log.guests.push(g.id);
          log.counts.guests++;
        }
      }
    }
    const data = JSON.stringify(log);
    await tx.archiveReview.upsert({ where: { key: appliedKey(year) }, create: { key: appliedKey(year), data, updatedBy: actor }, update: { data, updatedBy: actor } });
    return log;
  }, { timeout: 120_000, maxWait: 10_000 });
}

/** Убрать всё, что создал перенос. Отметки при просмотре остаются */
export async function rollbackArchive(year: ArchiveYear = 2025): Promise<AppliedLog | null> {
  if (running) throw new ArchiveError("Идёт перенос — откатить можно, когда он закончится");
  return prisma.$transaction(async tx => {
    const prev = await tx.archiveReview.findUnique({ where: { key: appliedKey(year) } });
    if (!prev) return null;
    const log: AppliedLog = JSON.parse(prev.data);
    await undo(tx, log);
    await tx.archiveReview.delete({ where: { key: appliedKey(year) } });
    return log;
  }, { timeout: 120_000, maxWait: 10_000 });
}

// ─── Excel ───────────────────────────────────────────────────────────────────

/** Предпросмотр в Excel — тот же, что на странице, с отметками */
export function previewWorkbook(p: ArchivePreview): Buffer {
  const yes = (b: boolean) => (b ? "да" : "нет");
  const wb = XLSX.utils.book_new();
  const sheet = (rows: Record<string, string | number>[], widths: number[]) => {
    const ws = XLSX.utils.json_to_sheet(rows);
    ws["!cols"] = widths.map(wch => ({ wch }));
    if (ws["!ref"]) ws["!autofilter"] = { ref: ws["!ref"] };
    return ws;
  };
  const titleOf = new Map(p.events.map(e => [e.key, e]));
  XLSX.utils.book_append_sheet(wb, sheet(p.events.map(e => ({
    "Переносить": yes(e.include), "Дата": e.date, "Время": e.time, "Название": e.title, "Категория": e.category,
    "Уже в панели": e.linkLabel, "Резидентов": e.residents, "Гостей": e.guests, "Не переносятся": e.skipped,
    "Проверить": e.check, "Изменено вручную": yes(e.edited), "Все названия": e.titles, "Листы": e.sources, "Ячейки": e.cells,
  })), [10, 11, 7, 50, 17, 50, 10, 8, 13, 50, 10, 60, 18, 30]), "Мероприятия");
  XLSX.utils.book_append_sheet(wb, sheet(p.people.map(x => ({
    "Дата": titleOf.get(x.eventKey)?.date ?? "", "Мероприятие": titleOf.get(x.eventKey)?.title ?? "",
    "Переносить": yes(x.include), "Как": x.as === "resident" ? "резидент" : "гость", "Имя": x.name, "Как записано": x.raw,
    "Резидент в панели": x.residentLabel, "Совпадение": x.match, "Почему": x.why, "Пометка": x.note,
    "Изменено вручную": yes(x.edited), "Ячейка": x.cell, ...(p.year === 2026 ? { "В «Посещениях»": yes(x.attended) } : {}),
  })), [11, 40, 10, 9, 28, 32, 28, 11, 34, 34, 10, 22, 12]), "Люди");
  XLSX.utils.book_append_sheet(wb, sheet(p.skipped.map(s => ({ "Ячейка": s.cell, "Текст": s.text, "Почему пропущено": s.why })), [24, 60, 40]), "Не распознано");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
