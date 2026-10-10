import test from "node:test";
import assert from "node:assert/strict";
import {
  residentState, tracksMembership, membershipFilterState, canToggleAccess, STATE_ORDER, STATE_INFO,
} from "../src/lib/resident-state";

/**
 * Одно состояние человека вместо двух полей. Главное, ради чего всё делалось:
 * вышедший — это «вышел», а не «заблокирован», и долга по членству у него нет.
 */

const base = { status: "active", stage: "active", isStaff: false, telegramId: "42" };
const now = new Date("2026-10-03T09:00:00Z");
const longAgo = new Date("2026-01-01T09:00:00Z");

test("действующий резидент — «В клубе»", () => {
  assert.equal(residentState(base), "member");
});

test("вышедший — «вышел», хотя доступ к боту у него закрыт", () => {
  assert.equal(residentState({ ...base, stage: "left", status: "blocked" }), "left");
});

test("закрытый доступ без выхода — «доступ закрыт»", () => {
  assert.equal(residentState({ ...base, status: "blocked" }), "blocked");
});

test("без Telegram ID — «не вошёл в бот», даже на внедрении", () => {
  assert.equal(residentState({ ...base, telegramId: null }), "invited");
  assert.equal(residentState({ ...base, telegramId: null, stage: "onboarding" }), "invited");
});

test("внедрение", () => {
  assert.equal(residentState({ ...base, stage: "onboarding" }), "onboarding");
});

test("сотрудник — всегда сотрудник", () => {
  assert.equal(residentState({ ...base, isStaff: true, status: "blocked" }), "staff");
});

test("срок членства не считается у вышедших и сотрудников", () => {
  assert.equal(tracksMembership(base), true);
  assert.equal(tracksMembership({ ...base, stage: "left" }), false);
  assert.equal(tracksMembership({ ...base, isStaff: true }), false);
  assert.equal(membershipFilterState({ ...base, stage: "left", paidUntil: longAgo }, now), null);
  assert.equal(membershipFilterState({ ...base, isStaff: true, paidUntil: null }, now), null);
  assert.equal(membershipFilterState({ ...base, paidUntil: longAgo }, now), "expired");
  assert.equal(membershipFilterState({ ...base, paidUntil: null }, now), "none");
});

test("вышедшему доступ кнопкой не открывают", () => {
  assert.equal(canToggleAccess({ ...base, stage: "left", status: "blocked" }), false);
  assert.equal(canToggleAccess({ ...base, status: "blocked" }), true);
});

test("у каждого состояния есть подпись и место в порядке", () => {
  for (const st of STATE_ORDER) assert.ok(STATE_INFO[st].label && STATE_INFO[st].hint);
  assert.equal(STATE_ORDER.at(-1), "left");
});

test("платящий — только с оплаченным на сегодня членством", async () => {
  const { isPaying } = await import("../src/lib/resident-state");
  const soon = new Date("2026-10-10T09:00:00Z");
  const later = new Date("2027-03-01T09:00:00Z");
  assert.equal(isPaying({ ...base, paidUntil: later }, now), true);
  // «Истекает» — ещё оплачено
  assert.equal(isPaying({ ...base, paidUntil: soon }, now), true);
  assert.equal(isPaying({ ...base, paidUntil: longAgo }, now), false);
  assert.equal(isPaying({ ...base, paidUntil: null }, now), false);
  // Сотрудник и вышедший — не резиденты, даже с датой в будущем
  assert.equal(isPaying({ ...base, isStaff: true, paidUntil: later }, now), false);
  assert.equal(isPaying({ ...base, stage: "left", paidUntil: later }, now), false);
});
