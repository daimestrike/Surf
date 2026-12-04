import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { parseWorkbook, mergeDuplicates, splitName, digitsOf, nameKey } from "../src/lib/import-parse";
import { buildPlan, type ExistingUser } from "../src/lib/import-match";

/**
 * Разбор рабочей таблицы с резидентами.
 *
 * Проверяем на настоящем файле, который присылают в клуб: несколько листов,
 * заголовки разделов вперемешку с людьми, имя и фамилия в одной ячейке и в
 * произвольном порядке, телефоны в пяти видах. Прошлый импорт на этом файле
 * заводил ноль человек — искал колонку «Имя», которой там нет.
 */

const FILE = "/Users/ivanpopov/Downloads/Резиденты Q2 (2).xlsx";
const FILE2 = "/Users/ivanpopov/Downloads/Резиденты Q2 (3).xlsx";

function load() {
  const buf = readFileSync(FILE);
  return parseWorkbook(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
}

test("Разбор таблицы резидентов", async t => {
  await t.test("телефон приводится к единому виду", () => {
    assert.equal(digitsOf("7 988 245 67 66"), "79882456766");
    assert.equal(digitsOf("8 978 090 41 18"), "79780904118");
    assert.equal(digitsOf(9153155522), "79153155522", "номер без семёрки не достроился");
    assert.equal(digitsOf("+7 (918) 224-46-78"), "79182244678");
    assert.equal(digitsOf("не телефон"), null);
    assert.equal(digitsOf("12345"), null, "обрывок номера принят за телефон");
  });

  await t.test("имя и фамилия разбираются в любом порядке", () => {
    assert.deepEqual(splitName("Алексей Алиферов"), { firstName: "Алексей", lastName: "Алиферов" });
    assert.deepEqual(splitName("Вагина Наталья"), { firstName: "Наталья", lastName: "Вагина" });
    // «Екатерина» кончается на «-ина», как фамилия: по окончаниям не разобрать
    assert.deepEqual(splitName("Екатерина Романенкова"), { firstName: "Екатерина", lastName: "Романенкова" });
    assert.deepEqual(splitName("Бунин Илья"), { firstName: "Илья", lastName: "Бунин" });
  });

  await t.test("порядок слов не мешает узнать того же человека", () => {
    assert.equal(nameKey("Вагина Наталья"), nameKey("Наталья Вагина"));
    assert.equal(nameKey("Колчин Николай "), nameKey("николай колчин"));
    assert.notEqual(nameKey("Сергей Сергеев"), nameKey("Сергей Сергиенко"));
  });

  if (!existsSync(FILE)) {
    console.log("Файл клуба недоступен — проверки на нём пропущены");
    return;
  }

  const parsed = load();

  await t.test("сам выбирает нужный лист из шести", () => {
    assert.ok(parsed.sheetsSeen.length > 1, "в файле должен быть не один лист");
    assert.equal(parsed.sheetUsed, "Резиденты по группам");
  });

  await t.test("понимает колонки, названные по-своему", () => {
    // В файле колонка называется «Резидент», а прошлый импорт искал «Имя»
    assert.equal(parsed.columnMap.fullName, "Резидент");
    assert.equal(parsed.columnMap.phone, "Телефон");
    assert.equal(parsed.columnMap.username, "ТГ");
  });

  await t.test("заголовки разделов не становятся людьми", () => {
    const texts = parsed.skipped.map(s => s.text);
    assert.ok(texts.some(t => /ГРУППА СПИЦЫНА/.test(t)), "заголовок группы попал в люди");
    assert.ok(texts.some(t => /Старые резиденты/i.test(t)));
    // И наоборот: живых людей из безномерных разделов не потеряли
    const names = parsed.people.map(p => `${p.firstName} ${p.lastName ?? ""}`.trim());
    assert.ok(names.includes("Роман Репин"), "человек без номера строки принят за заголовок");
    assert.ok(names.includes("Марта Ушакова"));
  });

  await t.test("людей находит, а не пропускает весь файл", () => {
    assert.ok(parsed.people.length > 100, `нашли всего ${parsed.people.length}`);
    assert.ok(parsed.people.every(p => p.firstName), "у кого-то пустое имя");
  });

  await t.test("группа мастермайнда подтягивается с отдельного листа", () => {
    const withMm = parsed.people.filter(p => p.mmGroup);
    assert.ok(withMm.length > 30, `групп нашли всего ${withMm.length}`);
    const alif = parsed.people.find(p => p.lastName === "Алиферов");
    assert.equal(alif?.mmGroup, "Евгений Цыхманов");
  });

  await t.test("заметки менеджера не попадают в анкету резидента", () => {
    // «Комментарий» в таблице — это телефоны ассистентов и как связываться.
    // В анкете оно ушло бы в тексты знакомств Квантум Кофе
    assert.ok(!parsed.columnMap.about, "колонка комментариев принята за анкету");
    assert.equal(parsed.columnMap.internalNote, "Комментарий");
  });

  await t.test("повторы внутри файла склеиваются", () => {
    const { merged, collapsed } = mergeDuplicates(parsed.people);
    assert.ok(collapsed.length > 0, "повторы в файле есть, но не нашлись");
    assert.ok(merged.length < parsed.people.length);
    const names = merged.map(p => `${p.firstName} ${p.lastName ?? ""}`.trim());
    assert.equal(new Set(names).size, names.length, "после склейки остались одинаковые имена");
  });

  await t.test("на пустой базе всех заводим, никого не обновляем", () => {
    const { merged } = mergeDuplicates(parsed.people);
    const plan = buildPlan(merged, []);
    assert.equal(plan.counts.create, merged.length);
    assert.equal(plan.counts.update, 0);
    assert.equal(plan.counts.conflict, 0);
  });

  await t.test("повторная загрузка того же файла никого не задваивает", () => {
    const { merged } = mergeDuplicates(parsed.people);
    // База после первого импорта
    const existing: ExistingUser[] = merged.map((p, i) => ({
      id: `u${i}`, firstName: p.firstName, lastName: p.lastName,
      telegramId: p.telegramId, username: p.username, phoneDigits: p.phoneDigits,
    }));

    const plan = buildPlan(merged, existing);
    assert.equal(plan.counts.create, 0, `${plan.counts.create} человек завелись бы повторно`);
    // Люди без телефона и ника сопоставимы только по имени — их отдаём
    // менеджеру, а не склеиваем молча: полные тёзки в клубе возможны
    const nameOnly = merged.filter(p => !p.phoneDigits && !p.username && !p.telegramId).length;
    assert.equal(plan.counts.conflict, nameOnly, "спорными должны быть ровно те, у кого нет ключей");
    assert.equal(plan.counts.update + plan.counts.conflict, merged.length);
  });

  await t.test("совпадение только по имени уходит на решение менеджера", () => {
    const person = { ...mergeDuplicates(parsed.people).merged[0], phoneDigits: null, username: null, telegramId: null };
    const plan = buildPlan([person], [{
      id: "x", firstName: person.firstName, lastName: person.lastName,
      telegramId: null, username: null, phoneDigits: null,
    }]);
    assert.equal(plan.counts.conflict, 1, "тёзку склеили молча");
    assert.equal(plan.items[0].matchedBy, "name");
  });

  await t.test("сильный ключ сильнее имени: разные люди не склеиваются", () => {
    const [a] = mergeDuplicates(parsed.people).merged;
    // Полный тёзка, но с другим телефоном — это другой человек
    const plan = buildPlan([{ ...a, phoneDigits: "79990000000", username: null }], [{
      id: "x", firstName: a.firstName, lastName: a.lastName,
      telegramId: null, username: null, phoneDigits: "79991111111",
    }]);
    assert.equal(plan.counts.conflict, 1, "должен спросить, а не решить сам");
  });

  await t.test("заполненное в карточке не затирается пустым из файла", () => {
    const [a] = mergeDuplicates(parsed.people).merged;
    const plan = buildPlan([{ ...a, lastName: null, bizField: null }], [{
      id: "x", firstName: a.firstName, lastName: "Прежняя",
      telegramId: null, username: a.username, phoneDigits: a.phoneDigits,
    }]);
    assert.equal(plan.items[0].decision, "update");
    assert.ok(!(plan.items[0].changes ?? []).includes("фамилия"), "пустое поле собралось затереть фамилию");
  });
});

/**
 * Лист анкет «Информация о резидентах новая».
 *
 * Он устроен иначе, чем список по группам: колонка с именами не подписана,
 * телефонов и ников нет вовсе, а заголовки похожи друг на друга настолько, что
 * ФИО однажды увело себе колонку «Описание резидента» — именами стали абзацы.
 */
const SHEET = "Информация о резидентах новая ";

test("Лист анкет резидентов", async t => {
  if (!existsSync(FILE2)) {
    console.log("Файл с анкетами недоступен — проверки пропущены");
    return;
  }
  const buf = readFileSync(FILE2);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  const parsed = parseWorkbook(ab, SHEET);

  await t.test("разбирает именно указанный лист", () => {
    assert.equal(parsed.sheetUsed, SHEET);
    assert.ok(parsed.sheetsSeen.length > 1);
  });

  await t.test("находит колонку имён, хотя она не подписана", () => {
    assert.ok(parsed.people.length > 100, `людей нашли ${parsed.people.length}`);
    const names = parsed.people.map(p => `${p.firstName} ${p.lastName ?? ""}`.trim());
    assert.ok(names.includes("Алексей Алиферов"), "первого человека не разобрали");
    // Именами не должны стать абзацы анкеты
    assert.ok(parsed.people.every(p => p.firstName.length < 40), "в имя попал текст анкеты");
  });

  await t.test("похожие заголовки не достаются одному полю", () => {
    // «Описание резидента» содержит слово «резидент» — ФИО не должно его забрать
    assert.equal(parsed.columnMap.about, "Описание резидента");
    assert.equal(parsed.columnMap.bizDescription, "Описание бизнеса");
    assert.equal(parsed.columnMap.bizField, "Направление бизнеса");
    assert.notEqual(parsed.columnMap.fullName, "Описание резидента");
  });

  await t.test("анкета и заметка Артура лежат по разным полям", () => {
    const alif = parsed.people.find(p => p.lastName === "Алиферов")!;
    assert.match(String(alif.about), /стратегическом видении/);
    assert.match(String(alif.bizField), /Строительство/);
    assert.match(String(alif.bizDescription), /АЗС|металлоконструкц/);
    // Комментарии Артура — внутренние, в анкету резидента им нельзя
    assert.match(String(alif.internalNote), /падел/);
    assert.doesNotMatch(String(alif.about), /Комментари/);
  });

  await t.test("названия групп и разделов не становятся людьми", () => {
    const texts = parsed.skipped.map(s => s.text);
    assert.ok(texts.some(t => /^Группа /.test(t)), "заголовок группы попал в люди");
    assert.ok(texts.some(t => /Не распределены/i.test(t)));
    assert.ok(texts.some(t => /Вышли/i.test(t)));
    const names = parsed.people.map(p => `${p.firstName} ${p.lastName ?? ""}`.trim());
    assert.ok(!names.some(n => /^Группа |Модераторы|Вышли/.test(n)));
  });

  await t.test("дополняет пустое, но не трогает заполненное", () => {
    const alif = parsed.people.find(p => p.lastName === "Алиферов")!;
    const plan = buildPlan([alif], [{
      id: "x", firstName: "Алексей", lastName: "Алиферов",
      telegramId: null, username: null, phoneDigits: null,
    }]);
    // Контактов на листе нет — сопоставление только по имени, решает менеджер
    assert.equal(plan.items[0].decision, "conflict");
    assert.equal(plan.items[0].matchedBy, "name");
    const changes = plan.items[0].changes ?? [];
    assert.ok(changes.includes("описание бизнеса"), `в изменениях: ${changes.join(", ")}`);
    assert.ok(changes.includes("направление"));
  });
});
