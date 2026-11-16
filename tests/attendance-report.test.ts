import test from "node:test";
import assert from "node:assert/strict";
import { buildAttendanceReport, parsePeriod, previousPeriod, changePct, type ReportEvent } from "../src/lib/attendance-report";

// Чистый расчёт, без базы
const nov = parsePeriod("2026-11-01", "2026-11-30");
if ("error" in nov) throw new Error(nov.error);
const now = new Date("2026-12-05T12:00:00Z");

let seq = 0;
function ev(over: Omit<Partial<ReportEvent>, "date"> & { date: string }): ReportEvent {
  return {
    id: `e${++seq}`, title: `Событие ${seq}`, status: "active", postponedFrom: null, statusNote: "",
    walkIns: 0, category: { name: "Ужин" }, registrations: [], guests: [],
    ...over, date: new Date(over.date),
  } as ReportEvent;
}
const reg = (userId: string, attended: boolean | null, status = "paid") => ({ userId, status, attended });
const guest = (attended: boolean | null, status = "paid") => ({ status, attended });

test("период — дни по Москве включительно", () => {
  // 1 ноября 00:30 МСК = 31 октября 21:30 UTC — уже ноябрь
  const r = buildAttendanceReport([
    ev({ date: "2026-10-31T21:30:00Z", registrations: [reg("a", true)] }),
    ev({ date: "2026-10-31T20:30:00Z", registrations: [reg("b", true)] }),
    ev({ date: "2026-11-30T20:59:00Z", registrations: [reg("c", true)] }),
    ev({ date: "2026-11-30T21:00:00Z", registrations: [reg("d", true)] }),
  ], nov, now);
  assert.equal(r.held, 2);
  assert.equal(r.residentVisits, 2);
});

test("кривой период отклоняется", () => {
  assert.ok("error" in parsePeriod("2026-11-30", "2026-11-01"));
  assert.ok("error" in parsePeriod("", "2026-11-01"));
  assert.ok("error" in parsePeriod("2025-01-01", "2026-12-31"));
});

test("суммы, средние, конверсия и уникальные", () => {
  const r = buildAttendanceReport([
    // 3 резидента записаны, 2 пришли; гость пришёл; 4 без записи
    ev({ date: "2026-11-05T15:00:00Z", walkIns: 4,
      registrations: [reg("a", true), reg("b", true), reg("c", false), reg("x", null, "pending")],
      guests: [guest(true), guest(null, "pending")] }),
    // тот же резидент «a» ещё раз — посещение считается, уникальный нет
    ev({ date: "2026-11-12T15:00:00Z", registrations: [reg("a", true), reg("d", false)], guests: [guest(false)] }),
  ], nov, now);

  assert.equal(r.held, 2);
  assert.equal(r.residentVisits, 3);
  assert.equal(r.guestVisits, 1);
  assert.equal(r.walkIns, 4);
  assert.equal(r.totalVisits, 8);
  assert.equal(r.uniqueResidents, 2);
  assert.equal(r.avgResidents, 1.5);    // 3 / 2
  assert.equal(r.avgAll, 4);            // 8 / 2
  // записались (подтверждённые): 3+1 и 2+1 = 7, пришли из них 3+1 = 4 → 57%
  assert.equal(r.registered, 7);
  assert.equal(r.cameRegistered, 4);
  assert.equal(r.conversion, 57);
  assert.deepEqual(r.rows.map(x => x.conversion), [75, 33]);
});

test("неотмеченное мероприятие не занижает средние и конверсию", () => {
  const r = buildAttendanceReport([
    ev({ date: "2026-11-05T15:00:00Z", registrations: [reg("a", true), reg("b", false)] }),
    ev({ date: "2026-11-06T15:00:00Z", registrations: [reg("c", null), reg("d", null)] }),
  ], nov, now);
  assert.equal(r.held, 2);
  assert.equal(r.marked, 1);
  assert.equal(r.avgResidents, 1);
  assert.equal(r.conversion, 50);
  assert.equal(r.rows[1].conversion, null);
});

test("только счётчик без записи — в средние идёт, в конверсию нет", () => {
  const r = buildAttendanceReport([ev({ date: "2026-11-05T15:00:00Z", walkIns: 6, registrations: [reg("a", null)] })], nov, now);
  assert.equal(r.marked, 1);
  assert.equal(r.avgAll, 6);
  assert.equal(r.conversion, null);
});

test("будущие не проведены, отменённые — отдельным списком", () => {
  const r = buildAttendanceReport([
    ev({ date: "2026-11-22T15:00:00Z", registrations: [reg("a", true)] }),
    ev({ date: "2026-11-25T15:00:00Z", status: "cancelled", statusNote: "спикер заболел", registrations: [reg("b", true)] }),
  ], nov, new Date("2026-11-21T00:00:00Z"));
  assert.equal(r.held, 0);
  assert.equal(r.upcoming, 1);
  assert.equal(r.residentVisits, 0);
  assert.deepEqual(r.cancelled.map(c => c.note), ["спикер заболел"]);
});

test("перенос виден в периоде старой и новой даты, посещения — по новой", () => {
  const moved = ev({ date: "2026-12-03T15:00:00Z", status: "postponed", postponedFrom: new Date("2026-11-28T15:00:00Z"), registrations: [reg("a", true)] });
  const r = buildAttendanceReport([moved], nov, now);
  assert.equal(r.held, 0); // прошло уже в декабре
  assert.equal(r.postponed.length, 1);
  assert.equal(r.postponed[0].from, "2026-11-28T15:00:00.000Z");

  const dec = parsePeriod("2026-12-01", "2026-12-31");
  if ("error" in dec) throw new Error(dec.error);
  const r2 = buildAttendanceReport([moved], dec, now);
  assert.equal(r2.held, 1);
  assert.equal(r2.rows[0].postponedFrom, "2026-11-28T15:00:00.000Z");
  assert.equal(r2.postponed.length, 1);
});

test("охват, неактивные, средняя активность, топ и форматы", () => {
  const residents = ["a", "b", "c", "d"].map(id => ({ id, name: id.toUpperCase() }));
  const r = buildAttendanceReport([
    ev({ date: "2026-11-05T15:00:00Z", category: { name: "Ужин" }, walkIns: 2,
      registrations: [{ ...reg("a", true), name: "A" }, { ...reg("b", true), name: "B" }, { ...reg("s", true), name: "Сотрудник", counts: false }] }),
    ev({ date: "2026-11-12T15:00:00Z", category: { name: "Падел" },
      registrations: [{ ...reg("a", true), name: "A" }, { ...reg("c", false), name: "C" }] }),
  ], nov, now, residents);

  // сотрудник не резидент: ни в посещения, ни в уникальные
  assert.equal(r.residentVisits, 3);
  assert.equal(r.uniqueResidents, 2);
  assert.equal(r.residentsTotal, 4);
  assert.equal(r.coverage, 50);
  assert.equal(r.inactive, 2);
  assert.deepEqual(r.inactiveList.map(x => x.id), ["c", "d"]);
  assert.equal(r.avgActivity, 1.5);
  assert.deepEqual(r.topResidents.map(t => [t.id, t.visits]), [["a", 2], ["b", 1]]);
  assert.equal(r.mostVisited?.total, 4); // 2 резидента + 2 без записи
  assert.deepEqual(r.formats.map(f => [f.name, f.visits, f.events]), [["Ужин", 4, 1], ["Падел", 1, 1]]);
  // в записавшихся сотрудника тоже нет
  assert.equal(r.rows[0].residentsRegistered, 2);
});

test("прошлый период: месяц к месяцу, отрезок к отрезку той же длины", () => {
  const prev = previousPeriod(nov);
  assert.ok(!("error" in prev) && prev.from === "2026-10-01" && prev.to === "2026-10-31");
  const jan = parsePeriod("2026-01-01", "2026-01-31");
  if ("error" in jan) throw new Error(jan.error);
  const dec = previousPeriod(jan);
  assert.ok(!("error" in dec) && dec.from === "2025-12-01" && dec.to === "2025-12-31");
  const custom = parsePeriod("2026-11-10", "2026-11-19");
  if ("error" in custom) throw new Error(custom.error);
  const before = previousPeriod(custom);
  assert.ok(!("error" in before) && before.from === "2026-10-31" && before.to === "2026-11-09");
  assert.equal(changePct(12, 10), 20);
  assert.equal(changePct(8, 10), -20);
  assert.equal(changePct(5, 0), null);
});

test("без отметок охват неизвестен, форматы склеиваются без регистра", () => {
  const residents = [{ id: "a", name: "A" }];
  const empty = buildAttendanceReport([ev({ date: "2026-11-05T15:00:00Z", registrations: [reg("a", null)] })], nov, now, residents);
  assert.equal(empty.coverage, null);
  const r = buildAttendanceReport([
    ev({ date: "2026-11-05T15:00:00Z", category: { name: "бизнес" }, registrations: [reg("a", true)] }),
    ev({ date: "2026-11-06T15:00:00Z", category: { name: "Бизнес " }, registrations: [reg("a", true)] }),
  ], nov, now, residents);
  assert.deepEqual(r.formats.map(f => [f.name, f.visits, f.events]), [["бизнес", 2, 2]]);
});
