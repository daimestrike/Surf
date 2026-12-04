import * as XLSX from "xlsx";
import { nameKey, splitName } from "./import-parse";

/**
 * Перенос мероприятий 2025 и 2026 годов из таблицы «Календарь мероприятий Q».
 *
 * Аналитика считается по живым данным — мероприятиям и отметкам «пришёл», а
 * до осени 2026 их в системе почти нет: всё велось в таблице. Здесь таблица
 * разбирается в кандидатов: мероприятие (дата, название) и люди из списков.
 *
 * Источники за 2025 год:
 *  - «Записи QC» — открытые мероприятия, январь–декабрь: дата и название
 *    в шапке колонки, ниже — кто записался;
 *  - «Записи QB» — мероприятия резидентов, август–декабрь, дата в названии;
 *  - «Меро QB (копия) (копия)» — июнь;
 *  - «СтарыйКалендарь» — сетка по дням, июль–декабрь: только даты и названия.
 *
 * За 2026 год:
 *  - «Записи QC» — открытые мероприятия, январь–апрель;
 *  - «Записи QB» — колонки после «ЯНВАРЬ», по месяцам; дата и время — во
 *    второй строке («10.02 - 12:00») или в названии («Экскурсия 23.01»);
 *  - «Посещения» — отметки «пришёл» у резидентов, февраль–июль. Это уже не
 *    запись, а приход: где колонка заполнена, она главнее списка.
 *
 * Списки — это записи, а не отметки о приходе: отдельной отметки в таблице
 * нет. Поэтому всё с «?», «не точно», «отмена» считаем сомнительным и по
 * умолчанию не переносим. Деньги не переносим вовсе — так решили.
 *
 * Сам перенос — только после просмотра: сначала собирается предпросмотр
 * (scripts/archive-2025.ts preview), его правят руками, потом apply.
 */

export type ArchiveSource = "QC" | "QB" | "QB-июнь" | "Календарь" | "Посещения";
export const ARCHIVE_YEARS = [2025, 2026] as const;
export type ArchiveYear = typeof ARCHIVE_YEARS[number];
export const isArchiveYear = (y: unknown): y is ArchiveYear => ARCHIVE_YEARS.includes(Number(y) as ArchiveYear);

export interface ArchivePerson {
  /** Как записано в ячейке */
  raw: string;
  /** Очищенное имя */
  name: string;
  /** Родственник или спутник — точно не резидент */
  companion: boolean;
  /** Почему сомнительно: «?», «не точно», «отмена». Пусто — уверенно */
  doubtful: string;
  /** Что убрали из ячейки и стоит знать: «оплачено», «+1», «от Максима» */
  note: string;
  cell: string;
  /** Отмечен «пришёл» на листе «Посещения» */
  attended?: boolean;
}

export interface ArchiveCandidate {
  /** ГГГГ-ММ-ДД по МСК; null — дату по таблице не установить */
  date: string | null;
  /** ЧЧ:ММ, если указано */
  time: string | null;
  titles: string[];
  sources: ArchiveSource[];
  /** Ячейки, откуда взято: «Записи QC!G1». Первая — постоянный ключ мероприятия */
  refs: string[];
  people: ArchivePerson[];
  /** Что стоит проверить: «дата взята из календаря» */
  notes: string[];
  /** Колонка без даты: в какие дни искать такое же мероприятие (месяц листа) */
  span?: [string, string];
  /** Почему по умолчанию не переносим: «в таблице: отмена» */
  off?: string;
}

export interface ArchiveSkip { cell: string; text: string; why: string }

export interface ArchiveParse { candidates: ArchiveCandidate[]; skipped: ArchiveSkip[] }

const pad = (n: number) => String(n).padStart(2, "0");
/**
 * Граница слова для кириллицы: \b в JavaScript понимает только латиницу, и
 * «\bдр\b» не находил «ДР КВАНТУМ»
 */
const L = "А-Яа-яЁёA-Za-z";
const word = (body: string, flags = "i") => new RegExp(`(?<![${L}])(?:${body})(?![${L}])`, flags);
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const flat = (s: string) => s.replace(/\s+/g, " ").trim();

type Grid = string[][];
function gridOf(ws: XLSX.WorkSheet): Grid {
  const rows = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, raw: false, defval: "" });
  const width = Math.max(0, ...rows.map(r => r.length));
  return rows.map(r => Array.from({ length: width }, (_, i) => String(r[i] ?? "")));
}
const ref = (sheet: string, r: number, c: number) => `${sheet}!${XLSX.utils.encode_cell({ r, c })}`;

/**
 * Дата из ячейки: «1/8/25» → 2025-01-08, или число Excel (45665 — дни от
 * 30.12.1899): так хранятся настоящие даты, текстом они только показываются
 */
export function usDate(text: string): string | null {
  const serial = text.trim();
  if (/^\d{5}$/.test(serial) && Number(serial) > 40000 && Number(serial) < 60000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Number(serial) * 86_400_000);
    return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(serial);
  if (!m) return null;
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return iso(year, Number(m[1]), Number(m[2]));
}

const MONTHS: Array<[RegExp, number]> = [
  [/^янв/, 1], [/^фев/, 2], [/^мар/, 3], [/^апр/, 4], [/^ма[йя]/, 5], [/^июн/, 6],
  [/^июл/, 7], [/^авг/, 8], [/^сен/, 9], [/^окт/, 10], [/^ноя/, 11], [/^дек/, 12],
];
const monthOf = (word: string) => MONTHS.find(([re]) => re.test(word.toLowerCase()))?.[1] ?? null;

/** Дата из названия: «2 АВГ САНТОРИНИ», «29 окт Онлайн…», «6.11 УПРАВЛЕНЧЕСКИ…» */
export function dateInTitle(title: string, year: number = 2025): { date: string; rest: string } | null {
  const t = flat(title);
  let m = /^(\d{1,2})\s+([А-Яа-яЁё]{3,})\.?\s*(.*)$/.exec(t);
  if (m) {
    const month = monthOf(m[2]);
    if (month) return { date: iso(year, month, Number(m[1])), rest: m[3] };
  }
  m = /^(\d{1,2})\.(\d{1,2})\.?\s+(.*)$/.exec(t);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return { date: iso(year, Number(m[2]), Number(m[1])), rest: m[3] };
  // В конце: «Экскурсия 23.01», «IT безопасность⏎27.01»
  m = /^(.*?)\s*(\d{1,2})\.(\d{1,2})\.?$/.exec(t);
  if (m && m[1] && Number(m[3]) >= 1 && Number(m[3]) <= 12) return { date: iso(year, Number(m[3]), Number(m[2])), rest: m[1] };
  return null;
}

/** Вторая строка «Записей QB» 2026 года: «10.02 - 12:00», «25.06 - ?» или число Excel */
export function dateRow(text: string, year: number): { date: string; time: string | null } | null {
  const t = flat(text);
  const serial = usDate(t);
  if (serial) return serial.startsWith(`${year}-`) ? { date: serial, time: null } : null;
  const m = /^(\d{1,2})\.(\d{1,2})(?:\.\d{2,4})?(?:\s*[-–]\s*(\d{1,2})[:.](\d{2}))?/.exec(t);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12 || Number(m[1]) < 1 || Number(m[1]) > 31) return null;
  return { date: iso(year, Number(m[2]), Number(m[1])), time: m[3] ? `${pad(Number(m[3]))}:${m[4]}` : null };
}

/** Время из текста: «(13:00-18:00)», «10:00» */
const timeIn = (text: string) => /(\d{1,2})[:.](\d{2})/.exec(text)?.slice(1, 3).map(Number) ?? null;

// ─── Люди ────────────────────────────────────────────────────────────────────

const DOUBT: Array<[RegExp, string]> = [
  [/\?/, "под вопросом"],
  [/не\s*точно|не\s*факт|50\s*\/\s*50|постараюсь|подумаю|уточнить|планирую/i, "не точно"],
  [/отмен|не\s*(иде|пойд|приш|смож|буд)|не\s*отв/i, "отказ или отмена"],
  [/жду|надо\s+телемост/i, "ждали ответа"],
];

/** Не люди: подписи лиг, статусы, места, служебные пометки */
const STOP = new Set([
  "опытные", "новички", "любители", "желают", "маркетологи", "тренировка", "идут", "идет", "иду", "сумма", "спикер",
  "коммьюнити", "да", "нет", "без", "true", "false", "комментарии", "комментарий", "резиденты", "записаны", "онлайн",
  "бо", "б/о", "гусь", "аквариум", "гоголь", "сетбол", "ракетка", "своя", "нужна", "есть", "пара", "готова",
  "оплачено", "оплатил", "оплатила", "опл", "депозит", "ведущий", "фио", "количество", "участников", "мест",
  "лиге", "пришла", "пришел", "пришёл", "написала", "буду", "девушки", "парни", "с", "д", "в", "и",
]);
const STATUS = new Set(["не", "пришла", "пришел", "пришёл", "пришли", "будут", "будет", "буду", "придет", "придут", "смогли", "смогла", "смог"]);
/** Заголовок посреди списка: всё ниже него — не пришедшие */
const SECTION = /(хотели|не\s*оплатил|не\s*пришли|отказал|резерв|лист\s+ожидания)/i;
const COMMENT = /(будет|встреча|прийд|придет|смож|напиш|напомин|скинуть|запис|вечером|залил|ответ|возрат|возврат|подарок|бесплатно|из-за|телемост|начальник)/i;
const RELATIVE = new RegExp(`^(?:жена|супруга|супруг|муж|сын|дочь|дочка|ребенок|ребёнок|дети|девушка|парень|мама|папа|брат|сестра|друг|подруга)(?![${L}])`, "i");

/**
 * Одна ячейка → люди. В ячейке бывает несколько человек через перенос строки,
 * пометки об оплате, телефоны, «+1», «(от Максима)», суммы. Возвращает людей
 * и причину, если это не человек
 */
export function peopleInCell(text: string, cell: string): { people: ArchivePerson[]; skip?: string } {
  const parts = text.split(/\n|⏎/).map(flat).filter(Boolean);
  const people: ArchivePerson[] = [];
  let lastSkip = "";
  for (const raw of parts) {
    const notes: string[] = [];
    let t = raw;
    // В скобках — уточнение: «(модератор+инвестор)», «(Д?)», «(от Максима)». Убираем
    // до проверки на «?»: знак вопроса про лигу падела ничего не говорит о приходе
    t = t.replace(/\(([^)]*)\)?/g, (_, inner: string) => { if (inner.trim()) notes.push(inner.trim()); return " "; });
    const doubt = DOUBT.find(([re]) => re.test(t))?.[1] ?? "";
    // Хвост после тире — комментарий: «Кривогузов - оплачено», «Татьяна - чз Таню»
    t = t.replace(/\s[-–—]\s.*$/, m => { notes.push(m.replace(/^\s[-–—]\s/, "").trim()); return ""; });
    const handle = /@([A-Za-z0-9_]{4,})/.exec(t)?.[1] ?? "";
    t = t.replace(/@\S+/g, " ").replace(/\+?\d[\d\s()-]{8,}\d/g, " ");
    // Метки сегмента и формата: «Дарья QW», «Соколов блек», «онлайн Фисенко»
    t = t.replace(word("QW|QB|QC|блек|блэк|black|white|вайт|онлайн"), m => { notes.push(m.toLowerCase()); return " "; });
    // «+1», «+ жена», «с сыном», «+дена+2 ребенка» — человек пришёл не один
    t = t.replace(/\s*\+.*$/, m => { notes.push(`со спутниками: ${m.replace(/^\s*\+\s*/, "+")}`.trim()); return ""; });
    t = t.replace(new RegExp(`\\s+с\\s+(?:сыном|дочкой|дочерью|супругой|супругом|женой|мужем|семьей|семьёй|детьми|ребенком)(?![${L}]).*$`, "i"), m => { notes.push(m.trim()); return ""; });
    // «Александр от Ксю», «Марина от Максима» — чей-то гость
    t = t.replace(/\s+от\s+.+$/i, m => { notes.push(m.trim()); return ""; });
    t = t.replace(word("оплачено|оплатил[аи]?|опл|б/о|бо|блэк|вайт|чз|через|запись|только\\s+\\S+"), m => `\u0000${m}`)
      .replace(/\u0000.*$/, m => { notes.push(m.slice(1).trim()); return ""; });
    // Суммы «5000р», «3 000 руб.» — вместе с «р», но только после цифр: иначе
    // буква «р» пропадала из имён («Алифе ов»)
    t = t.replace(/^\d+[.)]\s*/, "").replace(/\d[\d\s]*(?:₽|руб\S*|р(?![А-Яа-яЁё]))\.?/gi, " ").replace(/[\d₽.,!?"«»:;]+/g, " ");
    const words = flat(t).split(" ").filter(w => /[A-Za-zА-Яа-яЁё]{2,}/.test(w));
    // Одни ник: «@stepstroy» — тоже человек, узнаём по username в карточке
    if (!words.length && handle) { people.push({ raw, name: `@${handle}`, companion: false, doubtful: doubt, note: notes.filter(Boolean).join("; "), cell }); continue; }
    if (!words.length) { lastSkip = "не имя: число, сумма или пометка"; continue; }
    // «не пришла», «не будут» — пометка к человеку строкой выше, а не человек
    if (words.every(w => STATUS.has(w.toLowerCase()))) { lastSkip = `status:${doubt || "отказ или отмена"}`; continue; }
    if (words.length === 1 && STOP.has(words[0].toLowerCase())) { lastSkip = "служебная пометка"; continue; }
    if (words.every(w => STOP.has(w.toLowerCase()))) { lastSkip = "служебная пометка"; continue; }
    const relative = RELATIVE.test(words.join(" "));
    if (!relative && (words.length > 4 || COMMENT.test(raw) && words.length > 2)) { lastSkip = "похоже на комментарий"; continue; }
    people.push({ raw, name: words.join(" "), companion: relative, doubtful: doubt, note: notes.filter(Boolean).join("; "), cell });
  }
  return people.length ? { people } : { people, skip: lastSkip || "пусто" };
}

// ─── Листы ───────────────────────────────────────────────────────────────────

function collect(grid: Grid, sheet: string, col: number, fromRow: number, source: ArchiveSource, skipped: ArchiveSkip[]) {
  const people: ArchivePerson[] = [];
  let section = "";
  for (let r = fromRow; r < grid.length; r++) {
    const text = grid[r][col].trim();
    if (!text) continue;
    if (SECTION.test(text) && (/:\s*$/.test(text) || text.split(/\s+/).length <= 4)) {
      section = `ниже пометки «${flat(text).replace(/:$/, "")}»`;
      skipped.push({ cell: ref(sheet, r, col), text, why: "заголовок: кто ниже — не пришёл" });
      continue;
    }
    const res = peopleInCell(text, ref(sheet, r, col));
    if (res.skip?.startsWith("status:")) {
      const prev = people[people.length - 1];
      if (prev && !prev.doubtful) prev.doubtful = `строкой ниже: «${flat(text)}»`;
      skipped.push({ cell: ref(sheet, r, col), text, why: "пометка к человеку выше — он отмечен «под вопросом»" });
      continue;
    }
    people.push(...res.people.map(p => (section && !p.doubtful ? { ...p, doubtful: section } : { ...p })));
    if (res.skip && !/^\d+$/.test(text)) skipped.push({ cell: ref(sheet, r, col), text, why: res.skip });
  }
  void source;
  return people;
}

/** «Записи QC»: строка 1 — дата, строка 2 — название, списки — с 46-й строки */
function parseQC(grid: Grid, skipped: ArchiveSkip[], year: number): ArchiveCandidate[] {
  const sheet = "Записи QC";
  const out: ArchiveCandidate[] = [];
  for (let c = 1; c < (grid[0]?.length ?? 0); c++) {
    const date = usDate(grid[0][c]);
    if (!date || !date.startsWith(`${year}-`)) continue;
    const title = flat(grid[1][c]);
    if (!title) { skipped.push({ cell: ref(sheet, 0, c), text: grid[0][c], why: "дата без названия — похоже на колонку сумм соседнего мероприятия" }); continue; }
    out.push({ date, time: null, titles: [title], sources: ["QC"], refs: [ref(sheet, 0, c)], people: collect(grid, sheet, c, 45, "QC", skipped), notes: [] });
  }
  return out;
}

/** «Записи QB»: 2025 — колонки до «ЯНВАРЬ»; дата — в названии */
function parseQB(grid: Grid, skipped: ArchiveSkip[], year: number): ArchiveCandidate[] {
  if (year === 2026) return parseQB2026(grid, skipped);
  const sheet = "Записи QB";
  const out: ArchiveCandidate[] = [];
  const end = grid[0].findIndex(v => /^январь/i.test(v.trim()));
  for (let c = 1; c < (end > 0 ? end : grid[0].length); c++) {
    const head = flat(grid[0][c]);
    if (!head || /^\d+$/.test(head)) continue;
    const dated = dateInTitle(head);
    const title = dated ? dated.rest || head : head;
    out.push({ date: dated?.date ?? null, time: null, titles: [title], sources: ["QB"], refs: [ref(sheet, 0, c)], people: collect(grid, sheet, c, 1, "QB", skipped), notes: [] });
  }
  return out;
}

const monthSpan = (year: number, month: number): [string, string] =>
  [iso(year, month, 1), iso(year, month, new Date(Date.UTC(year, month, 0)).getUTCDate())];
const monthMarker = (text: string) => { const i = MONTH_NAMES.indexOf(flat(text).toLowerCase()); return i >= 0 ? i + 1 : 0; };

/**
 * «Записи QB» 2026: после «ЯНВАРЬ» — блоки по месяцам («ФЕВРАЛЬ», «МАРТ»…).
 * У мероприятия три колонки: номер, люди (с названием в шапке), сумма.
 * Строка 2 — дата и время, списки — с 3-й строки
 */
function parseQB2026(grid: Grid, skipped: ArchiveSkip[]): ArchiveCandidate[] {
  const sheet = "Записи QB", year = 2026;
  const out: ArchiveCandidate[] = [];
  const start = grid[0].findIndex(v => /^январь/i.test(v.trim()));
  if (start < 0) return out;
  let month = 0;
  for (let c = start; c < grid[0].length; c++) {
    const head = flat(grid[0][c]);
    const marker = monthMarker(head);
    if (marker) {
      // Следующий «ЯНВАРЬ» — это уже 2027 год
      if (marker < month) break;
      month = marker;
      continue;
    }
    if (!head || /^\d+$/.test(head) || !month) continue;
    const row = flat(grid[1]?.[c] ?? "");
    const fromRow = dateRow(row, year);
    const fromTitle = dateInTitle(grid[0][c].replace(/\n/g, " "), year);
    const date = fromRow?.date ?? fromTitle?.date ?? null;
    const title = flat((fromTitle?.rest || head).replace(/\bQB\s+и\s+QW\b/gi, " ")) || head;
    const notes: string[] = [];
    if (date && Number(date.slice(5, 7)) !== month) notes.push(`дата ${date.slice(8)}.${date.slice(5, 7)} — в блоке «${MONTH_NAMES[month - 1]}»`);
    out.push({
      date, time: fromRow?.time ?? null, titles: [title], sources: ["QB"], refs: [ref(sheet, 0, c)],
      people: collect(grid, sheet, c, 2, "QB", skipped), notes, span: monthSpan(year, month),
      off: /отмен/i.test(row) ? "в таблице: отмена" : undefined,
    });
  }
  return out;
}

/**
 * «Посещения»: строка 2 — названия по месяцам, ниже — резиденты и галочки
 * «пришёл». Дат нет: колонку приклеиваем к мероприятию того же месяца с
 * похожим названием. Пустую колонку (ни одной галочки) не берём — её не заполняли
 */
function parseVisits(grid: Grid, skipped: ArchiveSkip[]): ArchiveCandidate[] {
  const sheet = "Посещения", year = 2026;
  const out: ArchiveCandidate[] = [];
  let month = 0;
  for (let c = 1; c < (grid[1]?.length ?? 0); c++) {
    const head = flat(grid[1][c]);
    const marker = monthMarker(head);
    if (marker) { month = marker; continue; }
    if (!head || !month) continue;
    const people: ArchivePerson[] = [];
    for (let r = 2; r < grid.length; r++) {
      if (!/^true$/i.test(grid[r][c].trim())) continue;
      const name = flat(grid[r][0]);
      if (name) people.push({ raw: name, name, companion: false, doubtful: "", note: "отмечен в «Посещениях»", cell: ref(sheet, r, c), attended: true });
    }
    if (!people.length) { skipped.push({ cell: ref(sheet, 1, c), text: head, why: "в «Посещениях» ни одной отметки — колонку не заполняли" }); continue; }
    out.push({ date: null, time: null, titles: [head], sources: ["Посещения"], refs: [ref(sheet, 1, c)], people, notes: [], span: monthSpan(year, month) });
  }
  return out;
}

/** «Меро QB (копия) (копия)»: июнь, строка 1 — дата (не у всех), 2 — название */
function parseQBJune(grid: Grid, skipped: ArchiveSkip[], year = 2025): ArchiveCandidate[] {
  const sheet = "Меро QB (копия) (копия)";
  const out: ArchiveCandidate[] = [];
  for (let c = 0; c < (grid[0]?.length ?? 0); c++) {
    const title = flat(grid[1]?.[c] ?? "");
    if (!title) continue;
    const date = usDate(grid[0][c]);
    out.push({ date: date?.startsWith(`${year}-`) ? date : null, time: null, titles: [title], sources: ["QB-июнь"], refs: [ref(sheet, 1, c)], people: collect(grid, sheet, c, 2, "QB-июнь", skipped), notes: [] });
  }
  return out;
}

const MONTH_NAMES = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];

/**
 * «СтарыйКалендарь»: блоки по месяцам, внутри — недели. Первый блок без
 * подписи — июль 2025 (1 июля — вторник, как в таблице). В первой и последней
 * неделе есть дни соседних месяцев — их берём только в своём блоке
 */
function parseCalendar(grid: Grid, YEAR = 2025): ArchiveCandidate[] {
  const sheet = "СтарыйКалендарь";
  const out: ArchiveCandidate[] = [];
  let year = YEAR, month = 7;
  let days: number[] = [];
  let week = 0;
  for (let r = 0; r < grid.length; r++) {
    const label = flat(grid[r][0]);
    const marker = /^([А-Яа-яЁё]+)\s+(\d{4})$/.exec(label);
    if (marker && MONTH_NAMES.includes(marker[1].toLowerCase())) {
      month = MONTH_NAMES.indexOf(marker[1].toLowerCase()) + 1; year = Number(marker[2]); week = 0; continue;
    }
    if (/неделя$/i.test(label)) { week++; days = []; continue; }
    // Строка с числами дней — сразу после «N неделя»
    if (!label && grid[r].slice(1, 8).some(v => /^\d{1,2}$/.test(v.trim()))) {
      days = grid[r].slice(1, 8).map(v => (/^\d{1,2}$/.test(v.trim()) ? Number(v) : 0));
      continue;
    }
    if (year !== YEAR || !/^Меро\s+Q/i.test(label)) continue;
    for (let i = 0; i < 7; i++) {
      const text = flat(grid[r][i + 1]);
      const day = days[i];
      if (!text || !day) continue;
      // Дни прошлого месяца в первой неделе и следующего — в последней
      if ((week === 1 && day > 20) || (week >= 4 && day < 8)) continue;
      const t = timeIn(text);
      out.push({ date: iso(year, month, day), time: t ? `${pad(t[0])}:${pad(t[1])}` : null, titles: [text.replace(/\(\s*\d{1,2}[:.]\d{2}.*?\)/, "").trim()],
        sources: ["Календарь"], refs: [ref(sheet, r, i + 1)], people: [], notes: [] });
    }
  }
  return out;
}

// ─── Сведение ────────────────────────────────────────────────────────────────

const GENERIC = new Set(["бизне", "встре", "онлай", "вебин", "мероп", "квант", "quant", "black", "встреч", "тема", "резид", "клуба", "клуб"]);
/** Сокращения в таблице и полные слова в панели: «ДР КВАНТУМ» — «День рождения клуба» */
const SYNONYM: Record<string, string> = { "др": "рожде", "нг": "новог", "мм": "масте", "бз": "завтр", "бэ": "экску" };
/** Основы слов названия для сравнения: «Бизнес-завтрак с Катей Омар» → завтр, катей, омар */
export function titleStems(title: string): Set<string> {
  return new Set(title.toLowerCase().replace(/ё/g, "е").split(/[^a-zа-я0-9]+/)
    .filter(w => w.length >= 4 || ["бз", "бэ", "мм", "нг", "кс", "др"].includes(w))
    .map(w => SYNONYM[w] ?? w.slice(0, 5)).filter(w => !GENERIC.has(w)));
}
const GENERIC4 = new Set(["бизн", "встр", "онла", "веби", "меро", "кван", "quan", "blac", "клуб", "рези", "тема", "мастер", "масте"]);
const shortStems = (title: string) => new Set([...titleStems(title)].map(w => w.slice(0, 4)).filter(w => w.length === 4 && !GENERIC4.has(w)));
const overlap = (a: Set<string>, b: Set<string>) => [...a].filter(x => b.has(x)).length;

/** Одно и то же мероприятие из разных листов — в одно: тот же день и общие слова в названии */
export function mergeCandidates(list: ArchiveCandidate[]): ArchiveCandidate[] {
  const out: ArchiveCandidate[] = [];
  // Сначала со списками людей: календарь подклеивается к ним, а не наоборот
  const ordered = [...list].sort((a, b) => Number(b.people.length > 0) - Number(a.people.length > 0));
  for (const c of ordered) {
    const stems = titleStems(c.titles.join(" "));
    // В тот же день хватает совпадения начала слова: «Лидия» и «…с Лидией Чернявской»
    const short = shortStems(c.titles.join(" "));
    const twin = c.date ? out.find(o => o.date === c.date && (overlap(titleStems(o.titles.join(" ")), stems) > 0 || overlap(shortStems(o.titles.join(" ")), short) > 0)) : undefined;
    if (!twin) { out.push({ ...c, titles: [...c.titles], sources: [...c.sources], refs: [...c.refs], people: [...c.people], notes: [...c.notes] }); continue; }
    for (const t of c.titles) if (!twin.titles.includes(t)) twin.titles.push(t);
    for (const s of c.sources) if (!twin.sources.includes(s)) twin.sources.push(s);
    twin.refs.push(...c.refs);
    twin.people.push(...c.people);
    twin.time ??= c.time;
    twin.notes.push(...c.notes);
  }
  return out.sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
}

/** Какие месяцы покрывает лист: колонку без даты ищем только среди них */
const SPAN: Partial<Record<ArchiveSource, [string, string]>> = { "QB": ["2025-08-01", "2025-12-31"], "QB-июнь": ["2025-06-01", "2025-06-30"] };

/**
 * Колонка без даты («ДР КВАНТУМ» в «Записи QB») — то же мероприятие, что
 * в календаре, если за месяцы листа нашлось ровно одно с похожим названием.
 * Иначе остаётся без даты: её впишут в предпросмотре руками
 */
const absorb = (twin: ArchiveCandidate, c: ArchiveCandidate, note: string) => {
  for (const t of c.titles) if (!twin.titles.includes(t)) twin.titles.push(t);
  for (const s of c.sources) if (!twin.sources.includes(s)) twin.sources.push(s);
  twin.refs.push(...c.refs);
  twin.people.push(...c.people);
  twin.notes.push(note);
};
const undatedNote = (twins: ArchiveCandidate[]) =>
  twins.length ? `в таблице нет даты; похожие: ${twins.map(t => `${t.date} ${t.titles[0]}`).join("; ")}` : "в таблице нет даты — впишите, иначе не переносится";

export function attachUndated(list: ArchiveCandidate[]): ArchiveCandidate[] {
  const out = list.filter(c => c.date);
  for (const c of list.filter(x => !x.date && x.sources[0] !== "Посещения")) {
    const span = c.span ?? SPAN[c.sources[0]];
    const stems = titleStems(c.titles.join(" "));
    const twins = span ? out.filter(o => o.date! >= span[0] && o.date! <= span[1] && overlap(titleStems(o.titles.join(" ")), stems) > 0) : [];
    if (twins.length !== 1) { out.push({ ...c, notes: [...c.notes, undatedNote(twins)] }); continue; }
    absorb(twins[0], c, `список «${c.titles[0]}» был без даты — дата взята отсюда`);
  }
  out.push(...attachVisits(out, list.filter(x => !x.date && x.sources[0] === "Посещения")));
  return out.sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
}

/**
 * Колонки «Посещений» — к мероприятиям месяца. Сначала по названию: «Экскурсия
 * в Догму» — к «Бизнес-экскурсии ДОГМА», опечатки прощаются («Печорин» и
 * «Печерин»). Колонки идут по порядку дат, поэтому одинаковые («Падел с
 * Quantum Black» дважды в марте) разводим по соседям: колонка между ужином
 * 3 марта и завтраком 10-го — это тренировка 6-го. Каждому мероприятию — одна
 * колонка. Что не приклеилось — остаётся без даты, её можно вписать руками
 */
function attachVisits(dated: ArchiveCandidate[], visits: ArchiveCandidate[]): ArchiveCandidate[] {
  const taken = new Set<ArchiveCandidate>();
  const at: Array<string | null> = visits.map(() => null);
  const score = (v: ArchiveCandidate, o: ArchiveCandidate) => {
    const mine = [...titleStems(v.titles.join(" "))], theirs = [...titleStems(o.titles.join(" "))];
    return mine.filter(a => theirs.some(b => close(a, b))).length * 2 + overlap(shortStems(v.titles.join(" ")), shortStems(o.titles.join(" ")));
  };
  const pool = (v: ArchiveCandidate, i: number, bounded: boolean) => {
    let [lo, hi] = v.span!;
    if (bounded) {
      for (let j = i - 1; j >= 0; j--) if (at[j] && visits[j].span![0] === v.span![0]) { lo = at[j]!; break; }
      for (let j = i + 1; j < visits.length; j++) if (at[j] && visits[j].span![0] === v.span![0]) { hi = at[j]!; break; }
    }
    return dated.filter(o => !taken.has(o) && o.date! >= lo && o.date! <= hi);
  };
  const best = (v: ArchiveCandidate, list: ArchiveCandidate[]) => {
    const top = Math.max(0, ...list.map(o => score(v, o)));
    return top ? list.filter(o => score(v, o) === top) : [];
  };
  const attach = (i: number, twin: ArchiveCandidate, note = "") => {
    absorb(twin, visits[i], `отметки «пришёл» — из «Посещений» («${visits[i].titles[0]}»)${note}`);
    taken.add(twin);
    at[i] = twin.date;
  };
  visits.forEach((v, i) => { const twins = best(v, pool(v, i, false)); if (twins.length === 1) attach(i, twins[0]); });
  for (let changed = true; changed;) {
    changed = false;
    visits.forEach((v, i) => {
      if (at[i]) return;
      const near = pool(v, i, true);
      const twins = best(v, near);
      if (twins.length === 1) { attach(i, twins[0]); changed = true; }
      else if (!twins.length && near.length === 1) { attach(i, near[0], " — названия разные, приклеено по соседним колонкам: проверьте"); changed = true; }
    });
  }
  return visits.filter((_, i) => !at[i]).map(v => ({ ...v, notes: [...v.notes, undatedNote(best(v, pool(v, visits.indexOf(v), true)))] }));
}

export function parseArchiveWorkbook(buffer: ArrayBuffer | Buffer, year: ArchiveYear = 2025): ArchiveParse {
  const wb = XLSX.read(buffer, { type: "buffer", cellDates: false });
  const skipped: ArchiveSkip[] = [];
  const sheet = (name: string) => (wb.Sheets[name] ? gridOf(wb.Sheets[name]) : null);
  const qc = sheet("Записи QC"), qb = sheet("Записи QB");
  const all = [
    ...(qc ? parseQC(qc, skipped, year) : []),
    ...(qb ? parseQB(qb, skipped, year) : []),
  ];
  if (year === 2025) {
    const june = sheet("Меро QB (копия) (копия)"), cal = sheet("СтарыйКалендарь");
    all.push(...(june ? parseQBJune(june, skipped) : []), ...(cal ? parseCalendar(cal) : []));
  } else {
    // «Календарь26» — план с пометками, списков в нём нет; даты есть в самих «Записях»
    const visits = sheet("Посещения");
    all.push(...(visits ? parseVisits(visits, skipped) : []));
  }
  return { candidates: attachUndated(mergeCandidates(all)), skipped };
}

/** Самое подробное название из всех листов */
export function bestTitle(c: ArchiveCandidate): string {
  // Ячейка календаря бывает на два мероприятия дня: «10:00 Бизнес-завтрак… 14:00 Вебинар…» — такую не берём
  const clean = (t: string) => flat(t.replace(/\(?\d{1,2}[:.]\d{2}\s*[-–]\s*\d{1,2}[:.]\d{2}\)?/g, " ").replace(/^\d{1,2}[:.]\d{2}\s+/, ""));
  const single = c.titles.filter(t => (t.match(/\d{1,2}[:.]\d{2}/g) ?? []).length < 2 || c.titles.length === 1);
  return [...(single.length ? single : c.titles)].map(clean).sort((a, b) => b.length - a.length)[0].slice(0, 160);
}

// ─── Категория ───────────────────────────────────────────────────────────────

/** Категория по названию — из тех, что уже есть в панели */
export function guessCategory(title: string): string {
  const t = title.toLowerCase();
  if (word("падел|турнир\\S*|тренир\\S*|картинг|лазертаг|стречинг|спорт\\S*|йог\\S*").test(t)) return "Спорт";
  if (word("бизнес-завтрак\\S*|завтрак\\S*|бз").test(t)) return "Бизнес-завтрак";
  if (word("бизнес-экскурс\\S*|бэ").test(t)) return "Бизнес-экскурсия";
  if (word("экскурс\\S*").test(t)) return "Экскурсия";
  if (word("круглый стол").test(t)) return "Круглый стол";
  if (word("мафия|лото|бункер|кс|cs|cyber\\S*|игра|покер|квиз").test(t)) return "Развлечения";
  if (word("мм|мастермайнд\\S*").test(t)) return "Мастермайнд";
  if (word("др|день рожд\\S*|нг|новый год|вечерин\\S*|пати|party|фиеста|family|фэмили\\S*|детск\\S*|санторини").test(t)) return "Вечеринка";
  if (word("ужин\\S*|баня|бане|гостин\\S*|рыбалк\\S*|нетворк\\S*").test(t)) return "Нетворкинг";
  return "Встреча/воркшоп";
}

/**
 * Что по умолчанию не переносим — не мероприятие клуба: встреча одной группы
 * мастермайнда, Random Coffee, корпоратив команды. Общий ММ — переносим
 */
export function notAnEvent(title: string): string {
  const t = title.toLowerCase();
  if (/random\s*cof/.test(t)) return "Random Coffee — не мероприятие";
  if (word("мм").test(t) && !word("общий").test(t)) return "встреча группы мастермайнда — ведётся в разделе «Мастермайнд»";
  return "";
}

// ─── Сопоставление с резидентами ─────────────────────────────────────────────

export interface ArchiveResident { id: string; firstName: string; lastName: string | null; username?: string | null }
export type MatchLevel = "точно" | "похоже" | "проверить";
export interface ArchiveMatch { resident: ArchiveResident | null; level: MatchLevel | null; hint: string }

const low = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/ё/g, "е").trim();

/** Уменьшительные имена в таблице: «Вика Бобровская» — это Виктория Бобровская */
const SHORT: Record<string, string> = {
  "саша": "александр", "шура": "александр", "вика": "виктория", "женя": "евгений", "катя": "екатерина",
  "дима": "дмитрий", "миша": "михаил", "лена": "елена", "таня": "татьяна", "настя": "анастасия",
  "ксюша": "ксения", "юля": "юлия", "оля": "ольга", "наташа": "наталья", "света": "светлана",
  "леша": "алексей", "алеша": "алексей", "сережа": "сергей", "паша": "павел", "ваня": "иван",
  "коля": "николай", "вова": "владимир", "володя": "владимир", "маша": "мария", "даша": "дарья",
  "аня": "анна", "ира": "ирина", "слава": "вячеслав", "стас": "станислав", "витя": "виктор",
  "костя": "константин", "рома": "роман", "артем": "артем", "андрюша": "андрей", "галя": "галина",
  "надя": "надежда", "люба": "любовь", "толя": "анатолий", "гена": "геннадий", "гриша": "григорий",
  "лиза": "елизавета", "соня": "софья", "валера": "валерий", "вадик": "вадим", "эдик": "эдуард",
};
const given = (w: string) => SHORT[w] ?? w;
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
/** Опечатки и женские формы: «Алифевров», «Кривогузова» */
const close = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 5 && distance(a, b) <= (a.length >= 8 ? 2 : 1));

export function matchResident(name: string, residents: ArchiveResident[]): ArchiveMatch {
  if (name.startsWith("@")) {
    const nick = name.slice(1).toLowerCase();
    const hit = residents.find(r => (r.username ?? "").replace(/^@/, "").toLowerCase() === nick);
    return hit ? { resident: hit, level: "точно", hint: "по нику в Telegram" } : { resident: null, level: null, hint: "ник не найден в карточках" };
  }
  const key = nameKey(name);
  const exact = residents.filter(r => nameKey(`${r.firstName} ${r.lastName ?? ""}`) === key);
  if (exact.length === 1) return { resident: exact[0], level: "точно", hint: "" };
  const words = low(name).split(" ").filter(Boolean);
  const full = (r: ArchiveResident) => `${r.firstName} ${r.lastName ?? ""}`.trim();
  if (words.length >= 2) {
    const [a, b] = words;
    const hits = residents.filter(r => {
      const f = given(low(r.firstName)), l = low(r.lastName);
      return (close(given(a), f) && close(b, l)) || (close(given(b), f) && close(a, l));
    });
    if (hits.length === 1) return { resident: hits[0], level: exact.length ? "точно" : "похоже", hint: "" };
    if (hits.length > 1) return { resident: null, level: null, hint: `несколько: ${hits.map(full).join(", ")}` };
    // «Вика Бобровская», «Саша Изюрьев» — фамилия совпала, имя уменьшительное
    const bySurname = residents.filter(r => close(a, low(r.lastName)) || close(b, low(r.lastName)));
    if (bySurname.length === 1) return { resident: bySurname[0], level: "проверить", hint: "совпала фамилия" };
    return { resident: null, level: null, hint: "" };
  }
  const w = words[0] ?? "";
  if (!w) return { resident: null, level: null, hint: "" };
  const bySurname = residents.filter(r => close(w, low(r.lastName)));
  if (bySurname.length === 1) return { resident: bySurname[0], level: "похоже", hint: "только фамилия" };
  if (bySurname.length > 1) return { resident: null, level: null, hint: `несколько: ${bySurname.map(full).join(", ")}` };
  const byName = residents.filter(r => given(low(r.firstName)) === given(w));
  if (byName.length === 1) return { resident: byName[0], level: "проверить", hint: "только имя" };
  if (byName.length > 1) return { resident: null, level: null, hint: `только имя, подходят ${byName.length}` };
  return { resident: null, level: null, hint: "" };
}

/** Имя гостя для карточки гостя мероприятия */
export const guestName = (name: string) => {
  const s = splitName(name);
  return { firstName: s.firstName || name, lastName: s.lastName };
};
