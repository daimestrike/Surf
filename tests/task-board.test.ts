import test from "node:test";
import assert from "node:assert/strict";
import { fromTokens, toTokens } from "../src/lib/task-ref-format";
import { matchesQuery, refMatches, FILTER_REFS, ACTION_REFS } from "../src/lib/task-refs";
import { columnOf, parseRefs } from "../src/lib/task-board";

/** Доска задач: раскладка карточек и отсылки @ в тексте */

const cols = [
  { id: "todo", boardId: "b", isDone: false, order: 0 },
  { id: "work", boardId: "b", isDone: false, order: 1 },
  { id: "done", boardId: "b", isDone: true, order: 2 },
];

test("задача автоматики без колонки — в первой, выполненная — в «готово»", () => {
  assert.equal(columnOf({ boardId: null, columnId: null, doneAt: null }, cols), "todo");
  assert.equal(columnOf({ boardId: null, columnId: null, doneAt: new Date() }, cols), "done");
});

test("отметку поставили вне доски — карточка уходит в «готово» и обратно", () => {
  assert.equal(columnOf({ boardId: "b", columnId: "work", doneAt: null }, cols), "work");
  assert.equal(columnOf({ boardId: "b", columnId: "work", doneAt: new Date() }, cols), "done");
  assert.equal(columnOf({ boardId: "b", columnId: "done", doneAt: null }, cols), "todo");
});

test("отсылки: в поле читаемый текст, в базе — ссылки, туда и обратно без потерь", () => {
  const stored = "Позвони @[Иван Петров](/users/u1) и сделай @[Создать рассылку](/broadcasts?new=1)";
  const { text, refs } = fromTokens(stored);
  assert.equal(text, "Позвони @Иван Петров и сделай @Создать рассылку");
  assert.equal(toTokens(text, refs), stored);
  assert.deepEqual(parseRefs(stored).map(r => r.href), ["/users/u1", "/broadcasts?new=1"]);
});

test("длинная подпись не ломается о короткую: «@Иван» и «@Иван Петров»", () => {
  const refs = [{ label: "Иван", href: "/users/a" }, { label: "Иван Петров", href: "/users/b" }];
  assert.equal(toTokens("@Иван Петров и @Иван", refs), "@[Иван Петров](/users/b) и @[Иван](/users/a)");
});

test("поиск — по началу слова, без регистра", () => {
  assert.ok(matchesQuery("иван попов", "Ива"));
  assert.ok(!matchesQuery("Заканчивается членство", "ива"));
  const expiring = FILTER_REFS.find(r => r.href === "/users?due=expiring")!;
  assert.ok(refMatches(expiring, "продл"));
  assert.ok(refMatches(ACTION_REFS.find(r => r.href === "/broadcasts?new=1")!, "расс"));
});

test("сроки: группы по московскому календарю", async () => {
  const { bucketOf } = await import("../src/lib/task-due");
  // Суббота 10.10.2026, 10:00 МСК
  const now = new Date("2026-10-10T07:00:00Z");
  assert.equal(bucketOf(null, now), "none");
  assert.equal(bucketOf("2026-10-10T06:00:00Z", now), "overdue");
  assert.equal(bucketOf("2026-10-10T18:00:00Z", now), "today");
  assert.equal(bucketOf("2026-10-11T18:00:00Z", now), "tomorrow");
  assert.equal(bucketOf("2026-10-13T18:00:00Z", now), "nextweek");
  assert.equal(bucketOf("2026-10-25T18:00:00Z", now), "later");
});

test("перенос: время суток сохраняется, неделя кончилась — в неё не бросить", async () => {
  const { dueForBucket, shiftDue } = await import("../src/lib/task-due");
  const now = new Date("2026-10-10T07:00:00Z"); // суббота
  const meeting = "2026-10-08T12:00:00Z"; // четверг, 15:00 МСК
  assert.equal(dueForBucket("today", meeting, now), "2026-10-10T15:00");
  assert.equal(dueForBucket("tomorrow", null, now), "2026-10-11T21:00");
  assert.equal(dueForBucket("week", null, now), undefined);
  assert.equal(dueForBucket("nextweek", null, now), "2026-10-12T21:00");
  assert.equal(dueForBucket("none", meeting, now), null);
  assert.equal(dueForBucket("overdue", meeting, now), undefined);
  // В среду «эта неделя» — пятница
  assert.equal(dueForBucket("week", null, new Date("2026-10-07T07:00:00Z")), "2026-10-09T21:00");
  // +1 день от просроченного срока считается от сегодня
  assert.equal(shiftDue(meeting, 1, now), "2026-10-11T15:00");
});
