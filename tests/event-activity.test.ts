import test from "node:test";
import assert from "node:assert/strict";
import { eventActivity } from "../src/lib/event-activity";

const now = new Date("2026-11-20T12:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString();
const base = { status: "active", stage: "active", isStaff: false, telegramId: "1", joinedAt: null, createdAt: daysAgo(400) };
const visit = (n: number, attended: boolean | null = true) => ({ attended, event: { date: daysAgo(n) } });

test("был недавно — не помечаем", () => {
  assert.equal(eventActivity({ ...base, registrations: [visit(10)] }, now).inactive, false);
});

test("последний визит давно или ни разу — помечаем", () => {
  const a = eventActivity({ ...base, registrations: [visit(90), visit(5, false), visit(3, null)] }, now);
  assert.equal(a.inactive, true);
  assert.equal(a.lastVisit?.toISOString(), daysAgo(90));
  assert.equal(eventActivity({ ...base, registrations: [] }, now).inactive, true);
});

test("не зашедший в бот тоже резидент — помечаем", () => {
  assert.equal(eventActivity({ ...base, telegramId: null, registrations: [] }, now).inactive, true);
});

test("новичков, сотрудников и вышедших не трогаем", () => {
  assert.equal(eventActivity({ ...base, joinedAt: daysAgo(10), registrations: [] }, now).inactive, false);
  assert.equal(eventActivity({ ...base, createdAt: daysAgo(10), registrations: [] }, now).inactive, false);
  assert.equal(eventActivity({ ...base, isStaff: true, registrations: [] }, now).inactive, false);
  assert.equal(eventActivity({ ...base, stage: "left", status: "blocked", registrations: [] }, now).inactive, false);
});
