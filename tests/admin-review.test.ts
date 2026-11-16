import test from "node:test";
import assert from "node:assert/strict";
import { reviewAccounts, seenIsStale, seenText, isIdle, SEEN_TRACKING_SINCE, type ReviewAccount } from "../src/lib/admin-review";

const now = new Date("2026-11-20T15:00:00+03:00");
const acc = (p: Partial<ReviewAccount> & { id: string }): ReviewAccount => ({
  name: p.id, email: `${p.id}@test.invalid`, role: "assistant", staffUserId: "s-" + p.id,
  sectionAccess: null, canSeeAnalytics: false, lastSeenAt: now, ...p,
});

test("отметка «был в панели» пишется не чаще раза в 5 минут", () => {
  assert.equal(seenIsStale(null, now), true);
  assert.equal(seenIsStale(new Date(now.getTime() - 4 * 60_000), now), false);
  assert.equal(seenIsStale(new Date(now.getTime() - 5 * 60_000), now), true);
});

test("когда был в панели — по-человечески", () => {
  assert.equal(seenText(new Date(now.getTime() - 3 * 60_000), now), "сейчас в панели");
  assert.equal(seenText(new Date(now.getTime() - 25 * 60_000), now), "был 25 мин назад");
  assert.match(seenText(new Date("2026-11-20T09:05:00+03:00"), now), /^был сегодня в \d\d:\d\d$/);
  assert.match(seenText(new Date("2026-11-19T21:00:00+03:00"), now), /^был вчера в /);
  assert.match(seenText(null, now), /^не заходил с 16 ноября$/);
});

test("давно не заходил: без отметки — только когда отметки ведутся больше 30 дней", () => {
  assert.equal(isIdle({ lastSeenAt: null }, now), false);
  assert.equal(isIdle({ lastSeenAt: null }, new Date(SEEN_TRACKING_SINCE.getTime() + 31 * 86_400_000)), true);
  assert.equal(isIdle({ lastSeenAt: new Date("2026-10-01") }, now), true);
});

test("проверка аккаунтов находит дубли, пустой доступ и ассистента без привязки", () => {
  const list = [
    acc({ id: "a1", name: "Ангелина", role: "super_admin" }),
    acc({ id: "a2", name: " ангелина ", role: "super_admin", staffUserId: null }),
    acc({ id: "empty", sectionAccess: "[]" }),
    acc({ id: "nostaff", staffUserId: null }),
    acc({ id: "nostaff-notasks", staffUserId: null, sectionAccess: JSON.stringify(["events"]) }),
    acc({ id: "ok", sectionAccess: JSON.stringify(["tasks", "users"]) }),
  ];
  const f = reviewAccounts(list, now);
  const ids = (re: RegExp) => f.find(x => re.test(x.text))?.ids;
  assert.deepEqual(ids(/Несколько аккаунтов/), ["a1", "a2"]);
  assert.deepEqual(ids(/ни один раздел/), ["empty"]);
  assert.deepEqual(ids(/не привязан к сотруднику/), ["nostaff"]);
  // Без раздела «Задачи» привязка не нужна; у супер-админа — тоже
  assert.equal(f.some(x => x.ids.includes("nostaff-notasks") || (x.ids.includes("a2") && /привязан/.test(x.text))), false);
  assert.equal(f.some(x => x.ids.includes("ok")), false);
});

test("много супер-админов и неактивные аккаунты — подсказка, себя не считаем", () => {
  const old = new Date("2026-09-01");
  const list = [
    acc({ id: "me", role: "super_admin", lastSeenAt: old, isMe: true }),
    acc({ id: "s2", role: "super_admin" }), acc({ id: "s3", role: "super_admin" }),
    acc({ id: "s4", role: "super_admin", lastSeenAt: old }),
  ];
  const f = reviewAccounts(list, now);
  assert.deepEqual(f.find(x => /Не заходили/.test(x.text))?.ids, ["s4"]);
  assert.match(f.find(x => /Супер-администраторов — 4/.test(x.text))?.text ?? "", /ассистента/);
});
