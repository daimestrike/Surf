import test from "node:test";
import assert from "node:assert/strict";
import { usDate, dateInTitle, peopleInCell, guessCategory, notAnEvent, matchResident, mergeCandidates, type ArchiveCandidate } from "../src/lib/archive-2025";

test("даты: число Excel, «1/8/25» и дата в названии", () => {
  assert.equal(usDate("45622"), "2024-11-26");
  assert.equal(usDate("45813"), "2025-06-05");
  assert.equal(usDate("1/8/25"), "2025-01-08");
  assert.equal(usDate("341"), null);
  assert.deepEqual(dateInTitle("2 АВГ САНТОРИНИ"), { date: "2025-08-02", rest: "САНТОРИНИ" });
  assert.deepEqual(dateInTitle("6.11 УПРАВЛЕНЧЕСКИЕ ПОЕДИНКИ"), { date: "2025-11-06", rest: "УПРАВЛЕНЧЕСКИЕ ПОЕДИНКИ" });
});

test("люди из ячейки: буква «р» не теряется, суммы и метки убираются", () => {
  const one = (t: string) => peopleInCell(t, "A1").people;
  assert.equal(one("Алексей Алифиров 5000р")[0].name, "Алексей Алифиров");
  assert.equal(one("Дарья QW")[0].name, "Дарья");
  assert.equal(one("Кривогузов - оплачено")[0].name, "Кривогузов");
  assert.equal(one("Марина от Максима")[0].note, "от Максима");
  assert.equal(one("Иван?")[0].doubtful, "под вопросом");
  assert.equal(one("Сын Лысенко")[0].companion, true);
  assert.equal(one("@stepstroy")[0].name, "@stepstroy");
  assert.equal(peopleInCell("опытные", "A1").people.length, 0);
  assert.equal(one("Петров\nСидоров").length, 2);
});

test("категория и что не переносим — кириллица в границах слов", () => {
  assert.equal(guessCategory("ДР КВАНТУМ"), "Вечеринка");
  assert.equal(guessCategory("Осенний турнир по падел"), "Спорт");
  assert.equal(guessCategory("Бизнес-завтрак с Катей Омар"), "Бизнес-завтрак");
  assert.equal(guessCategory("Играем в лото"), "Развлечения");
  assert.notEqual(notAnEvent("ММ Цыхманов"), "");
  assert.notEqual(notAnEvent("Random Coffe"), "");
  assert.equal(notAnEvent("Общий ММ"), "");
});

test("сопоставление с резидентами: уменьшительные, женская форма, ник", () => {
  const rs = [
    { id: "1", firstName: "Виктория", lastName: "Бобровская" },
    { id: "2", firstName: "Сергей", lastName: "Кривогузов", username: "krivo_s" },
    { id: "3", firstName: "Сергей", lastName: "Анточий" },
  ];
  assert.equal(matchResident("Вика Бобровская", rs).resident?.id, "1");
  assert.equal(matchResident("Кривогузова", rs).level, "похоже");
  assert.equal(matchResident("@Krivo_S", rs).resident?.id, "2");
  assert.equal(matchResident("Сергей", rs).resident, null);
});

test("одно мероприятие из двух листов сводится в одно", () => {
  const c = (title: string, date: string, people: number): ArchiveCandidate => ({ date, time: null, titles: [title], sources: ["QC"], refs: [title],
    people: Array.from({ length: people }, (_, i) => ({ raw: `p${i}`, name: `p${i}`, companion: false, doubtful: "", note: "", cell: "" })), notes: [] });
  const out = mergeCandidates([c("Лидия", "2025-12-04", 2), c("Бизнес-завтрак с Лидией Чернявской", "2025-12-04", 3), c("Мафия", "2025-12-04", 1)]);
  assert.equal(out.length, 2);
  assert.equal(out.find(o => o.titles.includes("Лидия"))?.people.length, 5);
});
