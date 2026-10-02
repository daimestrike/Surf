import * as XLSX from "xlsx";

const SRC = "/Users/ivanpopov/Downloads/Резиденты Q2.xlsx";
const S = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ");

// Секции действующих резидентов. Всё остальное — вышедшие, потенциальные,
// «можно звать на меро» и модераторы без контактов — в клуб не заводим.
const ACTIVE = new Set(["Спицын", "Балабин", "Кривогузов", "5+", "Андреев", "Хачак", "Не распределены", "Без ММ"]);

const SECTION: Record<string, string> = {
  "ГРУППА СПИЦЫНА": "Спицын", "ГРУППА БАЛАБИН": "Балабин", "ГРУППА КРИВОГУЗОВ": "Кривогузов",
  "ГРУППА 5+": "5+", "Андреев": "Андреев", "Хачак": "Хачак",
  "Не распределены": "Не распределены", "БЕЗ ММ": "Без ММ",
  "Потенциальные резиденты": "—потенциальные", "МОДЕРАТОРЫ": "—модераторы", "ВЫШЛИ": "—вышли",
  "Старые резиденты": "—старые",
};
const isHeader = (t: string) => Object.keys(SECTION).some(k => t === k || t.startsWith("Можно звать"));

/** Имена, которые в таблице встречаются первым словом. Порядок «Фамилия Имя» тоже попадается */
const GIVEN = new Set(["Алексей","Екатерина","Евгений","Александр","Эдуард","Инга","Артур","Дмитрий","Денис","Рами","Виктор","Эленика","Олег","Андрей","Ибрагим","Валерий","Павел","Вика","Виктория","Михаил","Вячеслав","Игорь","Дарья","Наталья","Минур","Юрий","Аркадий","Владимир","Роман","Николай","Эвелина","Иван","Янина","Сергей","Максим","Илья","Никита","Марта","Алина","Татьяна","Ярослав","Артем","Артём","Станислав","Анна","Елена","Ольга","Мария","Светлана","Юлия","Ирина","Григорий","Константин","Антон","Кирилл","Егор","Тимур","Руслан","Марат"]);

function splitName(full: string): { first: string; last: string } {
  const parts = full.split(" ").filter(Boolean);
  if (parts.length === 1) return { first: parts[0], last: "" };
  const [a, b] = parts;
  // «Шатохин Игорь» → имя вторым словом
  if (!GIVEN.has(a) && GIVEN.has(b)) return { first: b, last: a };
  return { first: a, last: parts.slice(1).join(" ") };
}

/** Телефон к виду +7XXXXXXXXXX; мусор отбрасываем */
function normPhone(raw: string): string {
  const d = raw.replace(/\D/g, "");
  if (d.length < 10) return "";
  const core = d.length === 11 && (d[0] === "8" || d[0] === "7") ? d.slice(1) : d.length === 10 ? d : d.slice(-10);
  if (core.length !== 10) return "";
  return `+7${core}`;
}

/**
 * Дата рождения. В таблице она вперемешку: где-то текстом «25.02.1988»,
 * где-то экселевским числом вроде 30695 — его надо разворачивать в дату,
 * иначе в карточке резидента окажется бессмысленное число.
 */
function normDate(raw: unknown): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (!/^\d+$/.test(s)) return s;

  const parsed = XLSX.SSF.parse_date_code(Number(s));
  if (!parsed || !parsed.y) return s;
  const dd = String(parsed.d).padStart(2, "0");
  const mm = String(parsed.m).padStart(2, "0");
  return `${dd}.${mm}.${parsed.y}`;
}

const normTg = (raw: string) => {
  const v = raw.replace(/^@/, "").trim();
  return /^[A-Za-z0-9_]{4,32}$/.test(v) ? v : "";
};

const wb = XLSX.readFile(SRC);
const rows = XLSX.utils.sheet_to_json(wb.Sheets["Резиденты по группам"], { defval: "" }) as Record<string, string>[];

// Описания бизнеса с отдельного листа — по имени
const info = new Map<string, { about: string; field: string; biz: string }>();
for (const r of XLSX.utils.sheet_to_json(wb.Sheets["Информация о резидентах новая "], { defval: "" }) as Record<string, string>[]) {
  const name = S(r["__EMPTY"]);
  if (name) info.set(name.toLowerCase(), {
    about: S(r["Описание резидента"]), field: S(r["Направление бизнеса"]), biz: S(r["Описание бизнеса"]),
  });
}

let section = "";
const people: Record<string, string>[] = [];
const dropped: string[] = [];

for (const r of rows) {
  const a = S(r["__EMPTY"]), name = S(r["Резидент"]);
  const head = isHeader(a) ? a : isHeader(name) ? name : "";
  if (head) { section = SECTION[head] ?? (head.startsWith("Можно звать") ? "—гости" : head); continue; }
  if (!name || /^\d+$/.test(name)) continue;              // «55» — счётчик, не человек

  if (!ACTIVE.has(section)) { dropped.push(`${name} (${section})`); continue; }

  const { first, last } = splitName(name);
  const i = info.get(name.toLowerCase());
  const notes = [
    `Группа ММ: ${section}`,
    S(r["Вход"]) && `Вход: ${S(r["Вход"])}`,
    normDate(r["ДР"]) && `ДР: ${normDate(r["ДР"])}`,
    i?.field && `Направление: ${i.field}`,
    i?.biz && `Бизнес: ${i.biz}`,
    i?.about && `О резиденте: ${i.about}`,
    S(r["Комментарии"]) && `Комментарий: ${S(r["Комментарии"])}`,
  ].filter(Boolean).join("\n");

  people.push({ "Имя": first, "Фамилия": last, "Username": normTg(S(r["ТГ"])), "Телефон": normPhone(S(r["Телефон"])), "Заметки": notes });
}

console.log("К заведению:", people.length);
console.log("Отброшено (не действующие):", dropped.length);
console.log("  ", dropped.slice(0, 6).join("; "), "…");
console.log("\nБез телефона:", people.filter(p => !p["Телефон"]).map(p => p["Имя"] + " " + p["Фамилия"]).join(", ") || "нет");
console.log("Без Telegram:", people.filter(p => !p["Username"]).map(p => p["Имя"] + " " + p["Фамилия"]).join(", ") || "нет");
console.log("С описанием бизнеса:", people.filter(p => p["Заметки"].includes("Бизнес:")).length);
console.log("\nПервые 12:");
people.slice(0, 12).forEach(p => console.log("  ", (p["Имя"] + " " + p["Фамилия"]).padEnd(26), p["Телефон"].padEnd(13), "@" + p["Username"]));

const out = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(out, XLSX.utils.json_to_sheet(people), "Резиденты");
XLSX.writeFile(out, "/private/tmp/claude-501/-Users-ivanpopov-Desktop-wbsurf/227d24b5-3321-4337-879a-43e9132f65f9/scratchpad/residents-clean.xlsx");
console.log("\nфайл для импорта собран");
