import test from "node:test";
import assert from "node:assert/strict";
import { inBranch, branchLabel, parseShowIf, validateShowIf } from "../src/lib/presale-shared";
import { broadcastKeyboard, parseBroadcastButtons, startAction, validateBroadcastButtons } from "../src/lib/broadcast-buttons";
import { findStopWord, parseStopWords, suspicionSignals, chatNotice, rulesGreeting, incidentNotice } from "../src/lib/chat-moderation";

// ─── Ветки сценария ─────────────────────────────────────────────────────────

const roleQ = {
  kind: "role", order: 2, isActive: true, answers: "{}",
  options: JSON.stringify([{ key: "owner", label: "Собственник" }, { key: "top", label: "Топ-менеджер" }, { key: "other", label: "Другое" }]),
};
const cityQ = {
  kind: "city", order: 3, isActive: true, answers: "{}",
  options: JSON.stringify([{ key: "msk", label: "Москва" }, { key: "spb", label: "Петербург" }]),
};
const screens = [roleQ, cityQ];
const ownersOnly = JSON.stringify({ kind: "role", keys: ["owner"] });

test("ветка: без условия блок видят все", () => {
  assert.equal(inBranch({ showIf: "" }, {}, screens), true);
  assert.equal(inBranch({ showIf: null }, { role: "Топ-менеджер" }, screens), true);
});

test("ветка: блок собственника видит собственник и не видит топ-менеджер", () => {
  assert.equal(inBranch({ showIf: ownersOnly }, { role: "Собственник" }, screens), true);
  assert.equal(inBranch({ showIf: ownersOnly }, { role: "Топ-менеджер" }, screens), false);
  // старые заявки хранят код варианта
  assert.equal(inBranch({ showIf: ownersOnly }, { role: "owner" }, screens), true);
});

test("ветка: пока человек не ответил на вопрос — блок ветки не показываем", () => {
  assert.equal(inBranch({ showIf: ownersOnly }, { role: null }, screens), false);
});

test("ветка: вопрос удалили или выключили — блок видят все, а не никто", () => {
  assert.equal(inBranch({ showIf: ownersOnly }, {}, [cityQ]), true);
  assert.equal(inBranch({ showIf: ownersOnly }, {}, [{ ...roleQ, isActive: false }, cityQ]), true);
});

test("ветка: несколько вариантов — любой подходит", () => {
  const both = JSON.stringify({ kind: "role", keys: ["owner", "top"] });
  assert.equal(inBranch({ showIf: both }, { role: "Топ-менеджер" }, screens), true);
  assert.equal(inBranch({ showIf: both }, { role: "Другое" }, screens), false);
});

test("ветка: подпись для панели и разбор мусора", () => {
  assert.equal(branchLabel(ownersOnly, screens), "Роль: Собственник");
  assert.equal(branchLabel(JSON.stringify({ kind: "role", keys: ["gone"] }), screens), "Роль: варианты удалены");
  assert.equal(parseShowIf("{bad"), null);
  assert.equal(parseShowIf(JSON.stringify({ kind: "role", keys: [] })), null);
  assert.equal(parseShowIf(JSON.stringify({ kind: "zodiac", keys: ["x"] })), null);
});

test("ветка: проверка перед сохранением", () => {
  const block = { kind: "message", order: 5 };
  assert.equal(validateShowIf({ kind: "role", keys: ["owner"] }, block, screens), null);
  assert.match(validateShowIf({ kind: "role", keys: ["owner"] }, { kind: "message", order: 1 }, screens)!, /раньше/);
  assert.match(validateShowIf({ kind: "role", keys: ["nope"] }, block, screens)!, /нет/);
  assert.match(validateShowIf({ kind: "role", keys: ["owner"] }, { kind: "role", order: 5 }, screens)!, /самого себя/);
  assert.match(validateShowIf({ kind: "role", keys: ["owner"] }, { kind: "phone", order: 9 }, screens)!, /видят все/);
  assert.match(validateShowIf({ kind: "request", keys: ["x"] }, block, screens)!, /нет такого вопроса/);
});

// ─── Кнопки рассылок ────────────────────────────────────────────────────────

test("кнопки рассылки: разбор отбрасывает мусор и лишнее", () => {
  const parsed = parseBroadcastButtons(JSON.stringify([
    { text: " Сайт ", action: "url", target: " https://example.com " },
    { text: "", action: "events" },
    { text: "Что-то", action: "hack" },
    "строка",
    ...Array.from({ length: 10 }, (_, i) => ({ text: `К${i}`, action: "events" })),
  ]));
  assert.equal(parsed.length, 6);
  assert.deepEqual(parsed[0], { text: "Сайт", action: "url", target: "https://example.com" });
  assert.deepEqual(parseBroadcastButtons("{bad"), []);
});

test("кнопки рассылки: проверка", () => {
  assert.equal(validateBroadcastButtons([{ text: "Сайт", action: "url", target: "https://x.ru" }], false), null);
  assert.match(validateBroadcastButtons([{ text: "Сайт", action: "url", target: "x.ru" }], false)!, /http/);
  assert.match(validateBroadcastButtons([{ text: "Мероприятия", action: "events" }], false)!, /бот клуба/);
  assert.equal(validateBroadcastButtons([{ text: "Мероприятия", action: "events" }], true), null);
  assert.match(validateBroadcastButtons([{ text: "Записаться", action: "event" }], true)!, /мероприятие/);
});

test("кнопки рассылки: в личке — нажатие в боте, в группе — ссылка в личку", () => {
  const buttons = [
    { text: "Сайт", action: "url" as const, target: "https://x.ru" },
    { text: "Мероприятия", action: "events" as const },
    { text: "Записаться", action: "event" as const, target: "evt123456" },
  ];
  assert.deepEqual(broadcastKeyboard(buttons, { group: false }), {
    inline_keyboard: [
      [{ text: "Сайт", url: "https://x.ru" }],
      [{ text: "Мероприятия", callback_data: "bm:events" }],
      // из рассылки карточка уходит новым сообщением, а не правкой рассылки
      [{ text: "Записаться", callback_data: "bev:evt123456" }],
    ],
  });
  assert.deepEqual(broadcastKeyboard(buttons, { group: true, botUsername: "@club_bot" }), {
    inline_keyboard: [
      [{ text: "Сайт", url: "https://x.ru" }],
      [{ text: "Мероприятия", url: "https://t.me/club_bot?start=bm_events" }],
      [{ text: "Записаться", url: "https://t.me/club_bot?start=ev_evt123456" }],
    ],
  });
  // без username бота кнопки действий в группу не уходят, ссылка — уходит
  assert.deepEqual(broadcastKeyboard(buttons, { group: true }), { inline_keyboard: [[{ text: "Сайт", url: "https://x.ru" }]] });
  assert.equal(broadcastKeyboard([], { group: false }), undefined);
});

test("кнопки рассылки: callback_data укладывается в 64 байта", () => {
  const kb = broadcastKeyboard([{ text: "Записаться", action: "event", target: "c".repeat(30) }], { group: false })!;
  const data = (kb.inline_keyboard[0][0] as { callback_data: string }).callback_data;
  assert.ok(Buffer.byteLength(data) <= 64);
});

test("кнопки рассылки: разбор ?start=", () => {
  assert.deepEqual(startAction("bm_events"), { action: "events" });
  assert.deepEqual(startAction("bm_find"), { action: "find" });
  assert.deepEqual(startAction("ev_cmabc12345"), { eventId: "cmabc12345" });
  assert.equal(startAction("bm_url"), null);
  assert.equal(startAction("bm_event"), null);
  assert.equal(startAction("INVITE42"), null);
  assert.equal(startAction(null), null);
});

// ─── Модерация чатов ────────────────────────────────────────────────────────

test("стоп-слова: разбор", () => {
  assert.deepEqual(parseStopWords("Казино, ставки\nКрипт* ;  ; а, казино, Заработок  в телеграм"), ["казино", "ставки", "крипт*", "заработок в телеграм"]);
  assert.deepEqual(parseStopWords(""), []);
});

test("стоп-слова: слово целиком, звёздочка — окончание, ё = е", () => {
  const words = parseStopWords("ставки, крипт*, заработок в телеграм, всё");
  assert.equal(findStopWord("Делаю ставки на спорт", words), "ставки");
  assert.equal(findStopWord("Организуем доставки по Москве", words), null);
  assert.equal(findStopWord("Купи КРИПТОВАЛЮТУ сейчас", words), "крипт*");
  assert.equal(findStopWord("Лёгкий заработок   в Телеграм!", words), "заработок в телеграм");
  assert.equal(findStopWord("Все пришли?", words), "все");
  assert.equal(findStopWord("", words), null);
  assert.equal(findStopWord("ставки", []), null);
});

test("подозрительное: признаки рекламы", () => {
  const plain = { text: "Всем привет, кто был на встрече вчера?", entityTypes: [], forwarded: false, hasButtons: false };
  assert.deepEqual(suspicionSignals(plain), []);
  assert.deepEqual(suspicionSignals({ ...plain, text: "Подписывайтесь t.me/mychannel" }), ["ссылка"]);
  assert.deepEqual(suspicionSignals({ ...plain, entityTypes: ["text_link"] }), ["ссылка"]);
  assert.deepEqual(suspicionSignals({ ...plain, text: "пишите @super_seller" }), ["@упоминание"]);
  assert.deepEqual(suspicionSignals({ ...plain, text: "звоните +7 (999) 123-45-67" }), ["телефон"]);
  assert.deepEqual(suspicionSignals({ ...plain, forwarded: true, hasButtons: true }), ["пересылка", "кнопки"]);
  assert.deepEqual(suspicionSignals({ ...plain, text: "а".repeat(400) }), ["длинный текст"]);
});

test("тексты модерации экранируют HTML", () => {
  assert.equal(chatNotice("<b>Вася</b>", "ads", true), "🧹 Удалил сообщение &lt;b&gt;Вася&lt;/b&gt;: реклама в чате запрещена. Правила чата — /rules");
  assert.match(chatNotice("Петя", "stopword", false), /запрещённые в чате слова\.$/);
  assert.match(rulesGreeting(["Аня", "Боря"], "1. <без рекламы>"), /Аня, Боря, добро пожаловать![\s\S]*&lt;без рекламы&gt;/);
  const notice = incidentNotice({ chatTitle: "Чат", userName: "Спамер", username: "spam", userId: "42", kind: "ads", action: "failed", text: "купи", reason: "реклама", count: 3 });
  assert.match(notice, /Не смог удалить/);
  assert.match(notice, /нет права удалять/);
  assert.match(notice, /3-е нарушение/);
});
