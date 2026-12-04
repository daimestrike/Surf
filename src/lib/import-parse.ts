import * as XLSX from "xlsx";
import { parseBirthday } from "./birthday";

/**
 * Разбор рабочей таблицы с резидентами.
 *
 * На вход приходит не аккуратная выгрузка, а живая рабочая книга: несколько
 * листов, строки-заголовки групп вперемешку с людьми, имя и фамилия в одной
 * ячейке и в произвольном порядке, телефоны в пяти видах записи, даты то числом
 * Excel, то строкой. Прошлый импорт искал колонку «Имя», не находил её и молча
 * пропускал весь файл.
 *
 * Здесь только разбор и нормализация — без обращений к базе. Так это можно
 * прогнать тестом на реальном файле, а решение о записи принимается отдельно,
 * после того как менеджер посмотрит предпросмотр.
 */

/** Личные имена: по ним определяем, где имя, а где фамилия */
const GIVEN = new Set([
  "Алексей", "Александр", "Анатолий", "Андрей", "Антон", "Аркадий", "Арсений", "Артем", "Артём", "Артур",
  "Богдан", "Борис", "Вадим", "Валентин", "Валерий", "Василий", "Виктор", "Виталий", "Владимир", "Владислав",
  "Вячеслав", "Геннадий", "Георгий", "Григорий", "Даниил", "Данил", "Денис", "Дмитрий", "Евгений", "Егор",
  "Иван", "Игорь", "Илья", "Кирилл", "Константин", "Лев", "Леонид", "Максим", "Марат", "Марк", "Матвей",
  "Michael", "Михаил", "Никита", "Николай", "Олег", "Павел", "Пётр", "Петр", "Роман", "Руслан", "Сергей",
  "Станислав", "Степан", "Тимофей", "Тимур", "Фёдор", "Федор", "Эдуард", "Юрий", "Ярослав",
  "Ибрагим", "Минур", "Рами", "Рустам", "Азамат", "Аслан", "Эмиль", "Самвел", "Андраник", "Давид",
  "Алина", "Алла", "Анастасия", "Анна", "Валентина", "Валерия", "Вера", "Вика", "Виктория", "Галина",
  "Дарья", "Диана", "Евгения", "Екатерина", "Елена", "Елизавета", "Инга", "Инна", "Ирина", "Карина",
  "Кристина", "Ксения", "Лариса", "Любовь", "Людмила", "Маргарита", "Марина", "Мария", "Марта", "Надежда",
  "Наталья", "Наталия", "Нина", "Оксана", "Ольга", "Полина", "Светлана", "София", "Софья", "Тамара",
  "Татьяна", "Ульяна", "Эвелина", "Эленика", "Юлия", "Яна", "Янина", "Жанна", "Алёна", "Алена", "Ангелина",
]);

/** Колонка «имя» может называться по-разному в каждой выгрузке */
const COLUMNS: Record<string, string[]> = {
  fullName: ["резидент", "фио", "имя фамилия", "участник", "человек"],
  firstName: ["имя", "first_name", "firstname"],
  lastName: ["фамилия", "last_name", "lastname"],
  phone: ["телефон", "тел", "phone", "номер", "мобильный"],
  username: ["тг", "телеграм", "telegram", "username", "тг резидентов", "ник"],
  telegramId: ["telegram id", "telegramid", "telegram_id", "tg id"],
  bizField: ["направление", "сфера", "направление бизнеса"],
  // «Описание бизнеса» и «Описание резидента» — разные поля карточки. Порядок
  // в словаре важен: точное совпадение ищется раньше вхождения, иначе оба
  // столбца достались бы одному полю
  bizDescription: ["описание бизнеса", "о бизнесе", "чем занимается"],
  about: ["описание резидента", "описание", "о резиденте", "о себе"],
  // «Комментарий» в рабочих таблицах — заметки менеджера: телефоны ассистентов,
  // как с человеком связываться. Это внутреннее, и в анкету резидента такое
  // попадать не должно: оттуда оно ушло бы в тексты знакомств Квантум Кофе
  internalNote: ["комментарий", "комментарии", "заметки", "юр лицо"],
  birthday: ["др", "дата рождения", "birthday"],
};

export interface ParsedPerson {
  /** Номер строки в файле — чтобы менеджер мог найти её глазами */
  row: number;
  sheet: string;
  firstName: string;
  lastName: string | null;
  phone: string | null;
  phoneDigits: string | null;
  username: string | null;
  telegramId: string | null;
  bizField: string | null;
  bizDescription: string | null;
  about: string | null;
  /** Заметка менеджера — резидентам не показывается */
  internalNote: string | null;
  /** Группа мастермайнда — приезжает с отдельного листа-матрицы */
  mmGroup: string | null;
  /** День рождения в форме lib/birthday («1985-03-12» / «--03-12») */
  birthday: string | null;
  /** Что показалось странным в этой строке */
  notes: string[];
}

export interface ParseResult {
  people: ParsedPerson[];
  /** Строки, которые сочли не людьми: заголовки секций, итоги */
  skipped: Array<{ row: number; sheet: string; text: string; reason: string }>;
  /** Какой лист взяли за основной и почему */
  sheetUsed: string;
  sheetsSeen: string[];
  /** Как поняли колонки — менеджеру полезно проверить */
  columnMap: Record<string, string>;
}

const clean = (v: unknown): string =>
  String(v ?? "").replace(/\s+/g, " ").trim();

/** Только цифры, восьмёрка в начале — семёрка. Ключ, по которому ищем дубли */
export function digitsOf(raw: unknown): string | null {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (!d) return null;
  if (d.length === 10) d = "7" + d;
  if (d.length === 11 && d.startsWith("8")) d = "7" + d.slice(1);
  return d.length === 11 ? d : null;
}

export function usernameOf(raw: unknown): string | null {
  const v = clean(raw).replace(/^@+/, "").replace(/^https?:\/\/t\.me\//i, "");
  return /^[A-Za-z0-9_]{4,32}$/.test(v) ? v : null;
}

/**
 * Делит «Алексей Алиферов» на имя и фамилию.
 *
 * Порядок в файле не выдержан: 82 записи идут «Имя Фамилия», а 11 — наоборот
 * («Вагина Наталья»). По окончаниям это не разобрать: «Екатерина» кончается
 * на «-ина» ровно как фамилия. Поэтому опираемся на словарь личных имён.
 */
export function splitName(full: string): { firstName: string; lastName: string | null } {
  const words = clean(full).split(" ").filter(Boolean);
  if (words.length === 0) return { firstName: "", lastName: null };
  if (words.length === 1) return { firstName: words[0], lastName: null };

  const [a, b] = words;
  if (GIVEN.has(a) && !GIVEN.has(b)) return { firstName: a, lastName: b };
  if (GIVEN.has(b) && !GIVEN.has(a)) return { firstName: b, lastName: a };

  // Ни одно слово не узнали: оставляем как записано, менеджер поправит
  return { firstName: a, lastName: words.slice(1).join(" ") };
}

/** Ключ сравнения имён: порядок слов и регистр не важны */
export function nameKey(full: string): string {
  return clean(full).toLowerCase().replace(/ё/g, "е").split(" ").filter(Boolean).sort().join(" ");
}

/**
 * Строка-заголовок секции, а не человек.
 *
 * Отличаем осторожно: сначала я пробовал считать заголовком всё без номера
 * в первой колонке — и туда попали живые люди из раздела «Старые резиденты».
 */
function looksLikeSection(text: string): string | null {
  const t = clean(text);
  if (!t) return "пустая строка";
  if (/^(группа|без |не распределен|вышли|ушли|модератор|потенциальн|амбассадор|старые|новые|итого|всего|список)/i.test(t)) {
    return "заголовок раздела";
  }
  // Полностью заглавными людей не пишут
  if (t.length > 2 && t === t.toUpperCase() && /[А-ЯЁA-Z]/.test(t)) return "заголовок раздела";
  if (!/[А-Яа-яЁёA-Za-z]/.test(t)) return "не имя";
  return null;
}

/**
 * Раскладывает заголовки по полям карточки.
 *
 * Поодиночке искать нельзя: «Описание резидента» содержит слово «резидент»,
 * и колонка ФИО уводила себе анкету — именами становились абзацы текста.
 * Поэтому считаем совпадения для всех пар «поле ↔ заголовок» и раздаём жадно,
 * от самого уверенного: точное совпадение сильнее вхождения, длинный синоним
 * сильнее короткого, и каждый заголовок достаётся только одному полю.
 */
function mapColumns(headers: string[]): Record<string, number> {
  type Hit = { field: string; col: number; score: number };
  const hits: Hit[] = [];

  headers.forEach((raw, col) => {
    const h = clean(raw).toLowerCase();
    if (!h) return;
    for (const [field, words] of Object.entries(COLUMNS)) {
      for (const w of words) {
        if (h === w) hits.push({ field, col, score: 1000 + w.length });
        else if (w.length >= 3 && h.length >= 3 && h.includes(w)) hits.push({ field, col, score: w.length });
      }
    }
  });

  hits.sort((a, b) => b.score - a.score);
  const idx: Record<string, number> = {};
  const taken = new Set<number>();
  for (const field of Object.keys(COLUMNS)) idx[field] = -1;
  for (const hit of hits) {
    if (idx[hit.field] >= 0 || taken.has(hit.col)) continue;
    idx[hit.field] = hit.col;
    taken.add(hit.col);
  }
  return idx;
}

/** Есть ли у листа колонка под это поле — для оценки листа */
function findColumn(headers: string[], field: string): number {
  return mapColumns(headers)[field] ?? -1;
}

/**
 * Колонка с именами, у которой нет заголовка.
 *
 * На листе анкет первый столбец подписан пусто — там просто идут фамилии.
 * Ищем столбец, где больше половины значений выглядят как «Имя Фамилия».
 */
function guessNameColumn(rows: unknown[][]): number {
  const limit = Math.min(rows.length, 40);
  let best = -1, bestScore = 0;

  for (let col = 0; col < 6; col++) {
    let names = 0, filled = 0;
    for (let r = 1; r < limit; r++) {
      const v = clean(rows[r]?.[col]);
      if (!v) continue;
      filled++;
      if (/^[А-ЯЁA-Z][а-яёa-z-]+\s+[А-ЯЁA-Z][а-яёa-z-]+$/.test(v)) names++;
    }
    if (filled < 3) continue;
    const score = names / filled;
    if (score > 0.5 && score > bestScore) { bestScore = score; best = col; }
  }
  return best;
}

/** Насколько лист похож на список людей: по нему выбираем главный */
function scoreSheet(rows: unknown[][]): number {
  if (rows.length < 2) return 0;
  const headers = (rows[0] ?? []).map(clean);
  let score = 0;
  if (findColumn(headers, "fullName") >= 0) score += 10;
  if (findColumn(headers, "firstName") >= 0) score += 8;
  // Колонка имён без заголовка — лист анкет выглядит именно так
  if (findColumn(headers, "fullName") < 0 && guessNameColumn(rows) >= 0) score += 7;
  if (findColumn(headers, "phone") >= 0) score += 5;
  if (findColumn(headers, "username") >= 0) score += 5;
  // Длинный лист с людьми ценнее короткого справочника
  return score + Math.min(5, Math.floor(rows.length / 25));
}

/**
 * Группы мастермайнда лежат матрицей: колонка — группа, ячейки — имена.
 * Разворачиваем в «имя → группа», чтобы приложить к людям с главного листа.
 */
function readMastermind(rows: unknown[][]): Map<string, string> {
  const out = new Map<string, string>();
  if (rows.length < 2) return out;

  const headers = (rows[0] ?? []).map(clean);
  for (let col = 0; col < headers.length; col++) {
    const group = headers[col];
    // Служебные колонки — не группы
    if (!group || /^(по предварите|без мм|модератор|потенциальн|амбассадор)/i.test(group)) continue;
    if (!/[А-Яа-яЁё]/.test(group)) continue;

    for (let r = 1; r < rows.length; r++) {
      const value = clean(rows[r]?.[col]);
      // В группе стоят имена людей — двумя словами с заглавных
      if (/^[А-ЯЁ][а-яё-]+\s+[А-ЯЁ][а-яё-]+$/.test(value)) {
        out.set(nameKey(value), group);
      }
    }
  }
  return out;
}

/**
 * @param sheetName — разобрать именно этот лист. Не указан — выбираем сами
 *   по составу колонок: в рабочей книге список людей редко идёт первым.
 */
export function parseWorkbook(buffer: ArrayBuffer, sheetName?: string): ParseResult {
  const wb = XLSX.read(buffer, { type: "array" });
  const sheetsSeen = wb.SheetNames;

  const sheets = sheetsSeen.map(name => ({
    name,
    rows: XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, blankrows: false }) as unknown[][],
  }));

  const main = sheetName
    ? sheets.find(x => x.name === sheetName)
    : sheets.slice().sort((a, b) => scoreSheet(b.rows) - scoreSheet(a.rows))[0];
  if (!main || main.rows.length < 2) {
    return { people: [], skipped: [], sheetUsed: "", sheetsSeen, columnMap: {} };
  }

  // Мастермайнд — с листа, у которого в заголовках имена людей
  const mmSheet = sheets.find(s => s !== main && /групп/i.test(s.name));
  const mastermind = mmSheet ? readMastermind(mmSheet.rows) : new Map<string, string>();

  const headers = (main.rows[0] ?? []).map(clean);
  const idx = mapColumns(headers);

  // Столбец с именами может быть не подписан — тогда ищем его по содержимому
  if (idx.fullName < 0 && idx.firstName < 0) {
    const guessed = guessNameColumn(main.rows);
    if (guessed >= 0) idx.fullName = guessed;
  }

  const columnMap: Record<string, string> = {};
  for (const [field, i] of Object.entries(idx)) if (i >= 0) columnMap[field] = headers[i] || `столбец ${i + 1} (без заголовка)`;

  const people: ParsedPerson[] = [];
  const skipped: ParseResult["skipped"] = [];

  for (let r = 1; r < main.rows.length; r++) {
    const row = main.rows[r] ?? [];
    const rowNumber = r + 1;

    const rawName = idx.fullName >= 0 ? clean(row[idx.fullName]) : "";
    const rawFirst = idx.firstName >= 0 ? clean(row[idx.firstName]) : "";
    const rawLast = idx.lastName >= 0 ? clean(row[idx.lastName]) : "";
    const source = rawName || [rawFirst, rawLast].filter(Boolean).join(" ");

    const section = looksLikeSection(source);
    if (section) {
      if (clean(source)) skipped.push({ row: rowNumber, sheet: main.name, text: source, reason: section });
      continue;
    }

    const split = rawFirst
      ? { firstName: rawFirst, lastName: rawLast || null }
      : splitName(rawName);
    if (!split.firstName) {
      skipped.push({ row: rowNumber, sheet: main.name, text: source, reason: "не разобрали имя" });
      continue;
    }

    const notes: string[] = [];
    const phoneRaw = idx.phone >= 0 ? clean(row[idx.phone]) : "";
    const phoneDigits = digitsOf(phoneRaw);
    if (phoneRaw && !phoneDigits) notes.push(`телефон «${phoneRaw}» не разобрали`);

    const username = idx.username >= 0 ? usernameOf(row[idx.username]) : null;
    const usernameRaw = idx.username >= 0 ? clean(row[idx.username]) : "";
    if (usernameRaw && !username) notes.push(`ник «${usernameRaw}» не разобрали`);

    if (!phoneDigits && !username) notes.push("нет ни телефона, ни ника — сверить будет не с чем");

    const birthdayCell = idx.birthday >= 0 ? row[idx.birthday] : undefined;
    const birthday = birthdayCell === undefined || clean(birthdayCell) === "" ? null : parseBirthday(birthdayCell);
    if (birthdayCell !== undefined && clean(birthdayCell) !== "" && !birthday) notes.push(`день рождения «${clean(birthdayCell)}» не разобрали`);
    if (rawName && !GIVEN.has(split.firstName)) notes.push("имя не из словаря — проверьте, где имя, а где фамилия");

    people.push({
      row: rowNumber,
      sheet: main.name,
      firstName: split.firstName,
      lastName: split.lastName,
      phone: phoneDigits ? phoneRaw : null,
      phoneDigits,
      username,
      telegramId: idx.telegramId >= 0 ? (clean(row[idx.telegramId]).match(/^\d{5,}$/)?.[0] ?? null) : null,
      bizField: idx.bizField >= 0 ? clean(row[idx.bizField]) || null : null,
      bizDescription: idx.bizDescription >= 0 ? clean(row[idx.bizDescription]) || null : null,
      about: idx.about >= 0 ? clean(row[idx.about]) || null : null,
      internalNote: idx.internalNote >= 0 ? clean(row[idx.internalNote]) || null : null,
      mmGroup: mastermind.get(nameKey(source)) ?? null,
      birthday,
      notes,
    });
  }

  return { people, skipped, sheetUsed: main.name, sheetsSeen, columnMap };
}

/**
 * Повторы внутри самого файла — одного человека часто заводят дважды
 * в разных разделах. Склеиваем, дополняя пустые поля.
 */
export function mergeDuplicates(people: ParsedPerson[]): {
  merged: ParsedPerson[];
  collapsed: Array<{ name: string; rows: number[] }>;
} {
  const byKey = new Map<string, ParsedPerson>();
  const rowsOf = new Map<string, number[]>();

  for (const p of people) {
    // Телефон и ник надёжнее имени: по ним и склеиваем в первую очередь
    const key = p.phoneDigits ? `p:${p.phoneDigits}`
      : p.username ? `u:${p.username.toLowerCase()}`
      : `n:${nameKey(`${p.firstName} ${p.lastName ?? ""}`)}`;

    const seen = byKey.get(key);
    if (!seen) {
      byKey.set(key, { ...p });
      rowsOf.set(key, [p.row]);
      continue;
    }

    rowsOf.get(key)!.push(p.row);
    // Пустое не затирает заполненное
    seen.lastName ??= p.lastName;
    seen.phone ??= p.phone;
    seen.phoneDigits ??= p.phoneDigits;
    seen.username ??= p.username;
    seen.telegramId ??= p.telegramId;
    seen.bizField ??= p.bizField;
    seen.bizDescription ??= p.bizDescription;
    seen.about ??= p.about;
    seen.internalNote ??= p.internalNote;
    seen.birthday ??= p.birthday;
    seen.mmGroup ??= p.mmGroup;
  }

  /*
   * Второй проход: одного человека могли записать дважды — в одной строке с
   * ником, в другой без ничего. Ключи у таких строк разные, и первый проход их
   * не свёл. Здесь дописываем безключевую запись к тёзке, но только если тёзка
   * ровно один: при двух одинаковых именах выбирать за менеджера нельзя.
   */
  const byName = new Map<string, string[]>();
  for (const [key, p] of byKey) {
    byName.set(nameKey(`${p.firstName} ${p.lastName ?? ""}`), [
      ...(byName.get(nameKey(`${p.firstName} ${p.lastName ?? ""}`)) ?? []), key,
    ]);
  }

  for (const [, keys] of byName) {
    if (keys.length !== 2) continue;
    const keyless = keys.find(k => k.startsWith("n:"));
    const strong = keys.find(k => k !== keyless);
    if (!keyless || !strong) continue;

    const from = byKey.get(keyless)!, into = byKey.get(strong)!;
    into.lastName ??= from.lastName;
    into.bizField ??= from.bizField;
    into.about ??= from.about;
    into.internalNote ??= from.internalNote;
    into.birthday ??= from.birthday;
    into.mmGroup ??= from.mmGroup;
    rowsOf.set(strong, [...(rowsOf.get(strong) ?? []), ...(rowsOf.get(keyless) ?? [])].sort((a, b) => a - b));
    byKey.delete(keyless);
    rowsOf.delete(keyless);
  }

  const collapsed = [...rowsOf.entries()]
    .filter(([, rows]) => rows.length > 1)
    .map(([key, rows]) => {
      const p = byKey.get(key)!;
      return { name: `${p.firstName} ${p.lastName ?? ""}`.trim(), rows };
    });

  return { merged: [...byKey.values()], collapsed };
}
