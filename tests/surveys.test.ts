import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { questionMessage, surveyStats, parseOptions } from "../src/lib/survey-core";

let directory = "";
let prisma: PrismaClient;
let surveys: typeof import("../src/lib/surveys");
let bridge: Server;
/** Что «ушло в Telegram» — мост бота подменён локальным сервером */
const outbox: Array<{ chatId: string; text: string; replyMarkup?: { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> } }> = [];
const failFor = new Set<string>();
const saved = { db: process.env.DATABASE_URL, bridge: process.env.BOT_BRIDGE_URL };

test.before(async () => {
  bridge = createServer((req, res) => {
    let body = "";
    req.on("data", c => (body += c));
    req.on("end", () => {
      const m = JSON.parse(body);
      outbox.push(m);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(failFor.has(m.chatId) ? { ok: false, error: "bot was blocked by the user" } : { ok: true }));
    });
  });
  await new Promise<void>(r => bridge.listen(0, "127.0.0.1", r));
  process.env.BOT_BRIDGE_URL = `http://127.0.0.1:${(bridge.address() as AddressInfo).port}`;

  const root = await realpath(tmpdir());
  directory = await mkdtemp(path.join(root, "wbsurf-surveys-test-"));
  // Только новый временный SQLite; рабочая DATABASE_URL не используется.
  const databasePath = path.join(directory, "surveys.db");
  await writeFile(databasePath, "", { flag: "wx" });
  process.env.DATABASE_URL = `file:${databasePath}`;
  await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"),
    "db", "push", "--skip-generate", "--schema", path.resolve("prisma/schema.prisma")], {
    env: { ...process.env }, timeout: 60000, maxBuffer: 1000000,
  });
  ({ prisma } = await import("../src/lib/prisma"));
  surveys = await import("../src/lib/surveys");
});

test.after(async () => {
  if (prisma) await prisma.$disconnect();
  if (bridge) await new Promise(r => bridge.close(r));
  if (directory) await rm(directory, { recursive: true, force: true });
  for (const [k, env] of [["db", "DATABASE_URL"], ["bridge", "BOT_BRIDGE_URL"]] as const) {
    if (saved[k] === undefined) delete process.env[env]; else process.env[env] = saved[k];
  }
});

// ── Без базы ─────────────────────────────────────────────────────────────────

test("Кнопки вопроса: короткие варианты по два в ряд, «Другое» и «Пропустить» — отдельными рядами", () => {
  const m = questionMessage({ title: "Опрос <1>", intro: "Минута" }, { text: "Что понравилось?", kind: "single", options: ["Спикер", "Место", "Люди"], allowOther: true, optional: true }, 0, 3, "r1", { first: true });
  assert.match(m.text, /Опрос &lt;1&gt;/);
  assert.match(m.text, /Вопрос 1 из 3/);
  assert.deepEqual(m.keyboard.inline_keyboard.map(r => r.map(b => b.callback_data)), [
    ["sv:r1:0:0", "sv:r1:0:1"], ["sv:r1:0:2"], ["svo:r1:0"], ["svs:r1:0"],
  ]);
  for (const row of m.keyboard.inline_keyboard) for (const b of row) assert.ok(Buffer.byteLength(b.callback_data) <= 64);
});

test("Несколько вариантов — галочки у выбранных и «Готово»; оценка — пять кнопок в ряд", () => {
  const multi = questionMessage({ title: "", intro: "" }, { text: "Темы", kind: "multi", options: ["А", "Б"], allowOther: false, optional: false }, 1, 2, "r", { selected: [1] });
  assert.deepEqual(multi.keyboard.inline_keyboard.map(r => r[0].text), ["⬜️ А", "✅ Б", "Готово ✅"]);
  const rating = questionMessage({ title: "", intro: "" }, { text: "Оценка", kind: "rating", options: [], allowOther: true, optional: false }, 0, 1, "r");
  assert.equal(rating.keyboard.inline_keyboard.length, 1);
  assert.equal(rating.keyboard.inline_keyboard[0].length, 5);
});

test("Варианты из JSON: мусор не роняет", () => {
  assert.deepEqual(parseOptions("not json"), []);
  assert.deepEqual(parseOptions('[" a ", "", null, 2]'), ["a", "2"]);
});

test("Итоги: отклик от получивших, средняя оценка, проценты от ответивших", () => {
  const qs = [
    { id: "q1", text: "Оценка", kind: "rating", options: [], allowOther: false, optional: false },
    { id: "q2", text: "Что", kind: "multi", options: ["А", "Б"], allowOther: true, optional: false },
  ];
  const at = new Date().toISOString();
  const s = surveyStats(qs, [
    { id: "a", status: "completed", who: "Иван", userId: "u1", completedAt: at, answers: [
      { questionId: "q1", value: "5", optionIndex: 4, createdAt: at },
      { questionId: "q2", value: "А", optionIndex: 0, createdAt: at }, { questionId: "q2", value: "Б", optionIndex: 1, createdAt: at },
    ] },
    { id: "b", status: "started", who: "Пётр", userId: "u2", completedAt: null, answers: [
      { questionId: "q1", value: "4", optionIndex: 3, createdAt: at },
      { questionId: "q2", value: "своё", optionIndex: null, createdAt: at },
    ] },
    { id: "c", status: "sent", who: "Анна", userId: "u3", completedAt: null, answers: [] },
    { id: "d", status: "failed", who: "Олег", userId: "u4", completedAt: null, answers: [] },
  ]);
  assert.equal(s.delivered, 3);
  assert.equal(s.started, 2);
  assert.equal(s.completed, 1);
  assert.equal(s.completionRate, 33);
  assert.equal(s.perQuestion[0].ratingAvg, 4.5);
  assert.deepEqual(s.perQuestion[1].options.map(o => [o.count, o.pct]), [[1, 50], [1, 50]]);
  assert.deepEqual(s.perQuestion[1].texts.map(t => t.value), ["своё"]);
});

// ── С базой: отправка и ответы из бота ───────────────────────────────────────

async function eventSurvey() {
  const category = await prisma.eventCategory.create({ data: { name: `Кат ${Math.random()}` } });
  const event = await prisma.event.create({ data: { title: "Завтрак", description: "", date: new Date(), categoryId: category.id } });
  const mk = (firstName: string, telegramId: string | null) => prisma.user.create({ data: { firstName, telegramId } });
  const [came, absent, noTg, blocked] = await Promise.all([mk("Пришёл", `${Math.random()}`), mk("Не пришёл", `${Math.random()}`), mk("Без телеграма", null), mk("Заблокировал", `${Math.random()}`)]);
  await prisma.eventRegistration.createMany({ data: [
    { userId: came.id, eventId: event.id, status: "paid", attended: true },
    { userId: absent.id, eventId: event.id, status: "paid", attended: false },
    { userId: noTg.id, eventId: event.id, status: "paid" },
    { userId: blocked.id, eventId: event.id, status: "paid" },
  ] });
  failFor.add(blocked.telegramId!);
  const survey = await prisma.survey.create({ data: {
    title: "Как прошёл завтрак?", eventId: event.id, audience: "event",
    questions: { create: [
      { order: 0, text: "Оценка", kind: "rating", options: "[]" },
      { order: 1, text: "Что понравилось", kind: "multi", options: JSON.stringify(["Еда", "Люди", "Спикер"]), allowOther: true },
      { order: 2, text: "Придёте снова?", kind: "single", options: JSON.stringify(["Да", "Нет"]), optional: true },
      { order: 3, text: "Что улучшить", kind: "text", options: "[]" },
    ] },
  } });
  return { survey, came, absent, blocked };
}

test("Опрос мероприятия уходит пришедшим с Telegram; повторная отправка не дублирует", async () => {
  const { survey, came, absent, blocked } = await eventSurvey();
  outbox.length = 0;
  const r = await surveys.sendSurvey(survey.id);
  assert.deepEqual(r, { sent: 1, failed: 1 });
  assert.deepEqual(outbox.map(m => m.chatId).sort(), [came.telegramId, blocked.telegramId].sort());
  assert.ok(!outbox.some(m => m.chatId === absent.telegramId));
  assert.match(outbox[0].text, /Как прошёл завтрак/);
  assert.equal((await prisma.survey.findUniqueOrThrow({ where: { id: survey.id } })).status, "active");

  // Второй раз — только тому, кому не дошло
  outbox.length = 0;
  failFor.delete(blocked.telegramId!);
  assert.deepEqual(await surveys.sendSurvey(survey.id), { sent: 1, failed: 0 });
  assert.deepEqual(outbox.map(m => m.chatId), [blocked.telegramId]);
});

test("Ответы кнопками и текстом проходят опрос до конца, чужие и старые нажатия не засчитываются", async () => {
  const { survey, came } = await eventSurvey();
  await surveys.sendSurvey(survey.id);
  const tg = came.telegramId!;
  const resp = await prisma.surveyResponse.findUniqueOrThrow({ where: { surveyId_telegramId: { surveyId: survey.id, telegramId: tg } } });

  // Чужой Telegram не может ответить за человека
  assert.equal((await surveys.chooseOption(resp.id, "чужой", 0, 4)).ok, false);

  const s1 = await surveys.chooseOption(resp.id, tg, 0, 4);
  assert.ok(s1.ok && s1.next?.text.includes("Вопрос 2 из 4"));
  // Повторное нажатие на ту же оценку — вопрос уже позади
  assert.equal((await surveys.chooseOption(resp.id, tg, 0, 1)).ok, false);

  // Несколько: отметить два, снять один, «Другое» текстом, «Готово»
  await surveys.toggleOption(resp.id, tg, 1, 0);
  await surveys.toggleOption(resp.id, tg, 1, 1);
  const t = await surveys.toggleOption(resp.id, tg, 1, 1);
  assert.ok(t.ok && t.keyboard?.inline_keyboard[1][0].text.startsWith("⬜️"));
  assert.ok((await surveys.askOther(resp.id, tg, 1)).ok);
  const other = await surveys.answerText(tg, "Кофе");
  assert.ok(other?.ok);
  // После «Другого» в вопросе с несколькими ответами опрос идёт дальше
  const step2 = await prisma.surveyResponse.findUniqueOrThrow({ where: { id: resp.id } });
  assert.equal(step2.step, 2);

  const skip = await surveys.skipQuestion(resp.id, tg, 2);
  assert.ok(skip.ok && skip.next?.text.includes("Напишите ответ"));

  // Обычное сообщение, когда опрос ничего не ждёт, не перехватывается — проверим после конца
  const last = await surveys.answerText(tg, "  Больше места  ");
  assert.ok(last?.ok && last.next?.text.includes("Спасибо"));
  assert.equal(await surveys.answerText(tg, "привет"), null);

  const done = await prisma.surveyResponse.findUniqueOrThrow({ where: { id: resp.id }, include: { answers: true } });
  assert.equal(done.status, "completed");
  assert.deepEqual(done.answers.map(a => a.value).sort(), ["5", "Больше места", "Еда", "Кофе"].sort());
});

test("Закрытый опрос не принимает ответы, необязательность проверяется", async () => {
  const { survey, came } = await eventSurvey();
  await surveys.sendSurvey(survey.id);
  const tg = came.telegramId!;
  const resp = await prisma.surveyResponse.findUniqueOrThrow({ where: { surveyId_telegramId: { surveyId: survey.id, telegramId: tg } } });
  assert.equal((await surveys.skipQuestion(resp.id, tg, 0)).ok, false, "оценку пропускать нельзя");
  await prisma.survey.update({ where: { id: survey.id }, data: { status: "closed" } });
  const r = await surveys.chooseOption(resp.id, tg, 0, 2);
  assert.equal(r.ok, false);
  assert.match((r as { notice: string }).notice, /завершён/);
});
