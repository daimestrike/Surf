import test from "node:test";
import assert from "node:assert/strict";
import { parseBirthday, formatBirthday, birthdayInput, daysUntilBirthday, turningAge, whenText, yearsText } from "../src/lib/birthday";

const now = new Date("2026-11-16T12:00:00+03:00");

test("разбирает даты из таблиц и из поля ввода", () => {
  const cases: Array<[unknown, string | null]> = [
    ["12.03.1985", "1985-03-12"], ["12.03.85", "1985-03-12"], ["01.02.03", "2003-02-01"],
    ["12/3/1985", "1985-03-12"], ["12.03", "--03-12"], ["12-03", "--03-12"],
    ["12 марта 1985", "1985-03-12"], ["12 марта 1985 г.", "1985-03-12"], ["3 мая", "--05-03"], ["7 сен 90", "1990-09-07"],
    ["1985-03-12", "1985-03-12"], ["1985-03-12T00:00:00.000Z", "1985-03-12"], ["--03-12", "--03-12"],
    [31118, "1985-03-12"], ["31118", "1985-03-12"], [new Date(Date.UTC(1985, 2, 12)), "1985-03-12"],
    ["29.02.1988", "1988-02-29"], ["29.02", "--02-29"],
    ["29.02.1987", null], ["31.04.1990", null], ["12.13.1990", null], ["12.03.2030", null], ["", null], ["нет", null], [null, null],
  ];
  for (const [raw, want] of cases) assert.equal(parseBirthday(raw, now), want, String(raw));
});

test("показывает дату по-русски", () => {
  assert.equal(formatBirthday("1985-03-12"), "12 марта 1985");
  assert.equal(formatBirthday("1985-03-12", false), "12 марта");
  assert.equal(formatBirthday("--05-03"), "3 мая");
  assert.equal(birthdayInput("1985-03-12"), "12.03.1985");
  assert.equal(birthdayInput("--05-03"), "03.05");
  assert.equal(formatBirthday(null), "");
});

test("сколько дней до дня рождения и сколько исполнится — по Москве", () => {
  assert.equal(daysUntilBirthday("1985-11-16", now), 0);
  assert.equal(daysUntilBirthday("--11-17", now), 1);
  assert.equal(daysUntilBirthday("1990-11-15", now), 364);
  assert.equal(turningAge("1985-11-16", now), 41);
  assert.equal(turningAge("1985-11-20", now), 41);
  assert.equal(turningAge("1985-03-12", now), 42); // следующий — в марте 2027
  assert.equal(turningAge("--03-12", now), null);
  // 21:30 UTC 15-го — уже 16-е по Москве
  assert.equal(daysUntilBirthday("--11-16", new Date("2026-11-15T21:30:00Z")), 0);
  // 29 февраля в невисокосный год — 28-го
  assert.equal(daysUntilBirthday("1988-02-29", new Date("2027-02-28T09:00:00+03:00")), 0);
});

test("подписи", () => {
  assert.deepEqual([0, 1, 2, 5, 11, 21, 22].map(whenText), ["сегодня", "завтра", "через 2 дня", "через 5 дней", "через 11 дней", "через 21 день", "через 22 дня"]);
  assert.deepEqual([41, 42, 45, 11].map(yearsText), ["41 год", "42 года", "45 лет", "11 лет"]);
});
