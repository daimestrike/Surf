import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { Telegram } from "telegraf";
import type { Update } from "telegraf/types";
import { prisma } from "../src/lib/prisma";
import { probeVideo, sendVideoNote } from "../src/lib/video-notes";
import { createBot } from "../src/bot";
import type { BotConfig } from "../src/bot/types";

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-video-test[^/]*\.db$/);
const dir = mkdtempSync(path.join(tmpdir(), "wbsurf-video-fixtures-"));
const square = path.join(dir, "square.mp4");
const wide = path.join(dir, "wide.mp4");
const long = path.join(dir, "long.mp4");
const bad = path.join(dir, "bad.mp4");
for (const [file, size, seconds] of [[square, "128x128", "1"], [wide, "128x96", "1"], [long, "32x32", "61"]]) {
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `color=c=blue:s=${size}:r=1`, "-t", seconds, "-c:v", "libx264", "-pix_fmt", "yuv420p", file]);
}
writeFileSync(bad, "not a video");

const calls: { method: string; payload: Record<string, unknown> }[] = [];
let failVideo = false;
const originalCall = Telegram.prototype.callApi;
// Telegram network is replaced; these tests never contact real users.
Telegram.prototype.callApi = (async (method: string, payload: Record<string, unknown>) => {
  calls.push({ method, payload });
  if (method === "sendVideoNote" && failVideo) throw new Error("simulated Telegram outage");
  return { message_id: 1, chat: { id: 10, type: "private" }, date: 1, video_note: { file_id: "fake" } };
}) as typeof originalCall;
const configs = (id: string, module: "club" | "sales"): BotConfig => ({ id, token: "123:test", username: `${id}_bot`, displayName: id, modules: [module], isPrimary: module === "club", managerTelegramId: "", aiModel: "", aiPromptExtra: "", joinCode: "" });
let seq = 1;
function start(id: number, text = "/start", type = "private") {
  return { update_id: seq++, message: { message_id: seq, date: 1, chat: { id, type }, from: { id, is_bot: false, first_name: "Test" }, text, entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }] } } as Update;
}
function callback(id: number, data: string) {
  return { update_id: seq++, callback_query: { id: String(seq), chat_instance: "test", from: { id, is_bot: false, first_name: "Test" }, data, message: { message_id: 1, date: 1, chat: { id, type: "private" }, text: "Menu" } } } as Update;
}

test("Video notes: validation, migration, separate bots and real action handlers", async t => {
  await t.test("server rejects invalid, wide and overlong uploads", async () => {
    assert.deepEqual(await probeVideo(square), { duration: 1, length: 128 });
    await assert.rejects(probeVideo(wide), /квадратное/);
    await assert.rejects(probeVideo(long), /60 секунд/);
    await assert.rejects(probeVideo(bad), /исправный MP4/);
  });
  await t.test("additive migration preserves rows and can run twice", async () => {
    await prisma.user.create({ data: { id: "preserved", telegramId: "88", firstName: "Preserved", status: "blocked" } });
    for (const table of ["Broadcast", "DialogMessage"]) {
      await prisma.$executeRawUnsafe(`ALTER TABLE "${table}" DROP COLUMN "botId"`);
      await prisma.$executeRawUnsafe(`ALTER TABLE "${table}" DROP COLUMN "videoNoteId"`);
    }
    await prisma.$executeRawUnsafe('DROP TABLE "VideoNote"');
    await prisma.$executeRawUnsafe('DROP TABLE "BotVideoAction"');
    for (let i = 0; i < 2; i++) execFileSync(process.execPath, ["--import", "tsx", "scripts/migrate-video-notes.ts"], { env: process.env });
    assert.equal((await prisma.user.findUnique({ where: { id: "preserved" } }))?.firstName, "Preserved");
  });
  for (const id of ["club", "sales"]) {
    await prisma.bot.create({ data: { id, modules: JSON.stringify([id]), isPrimary: id === "club" } });
    await prisma.videoNote.create({ data: { id: `${id}-video`, botId: id, file: `${id}.mp4`, name: id, duration: 1, length: 128 } });
    await prisma.botVideoAction.create({ data: { botId: id, action: "start", videoNoteId: `${id}-video` } });
  }
  const club = createBot(configs("club", "club"));
  const sales = createBot(configs("sales", "sales"));
  club.botInfo = { id: 1, is_bot: true, first_name: "Club", username: "club_bot", can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false };
  sales.botInfo = { ...club.botInfo, id: 2, username: "sales_bot" };
  await t.test("cross-bot video references are rejected before Telegram", async () => {
    calls.length = 0;
    await assert.rejects(sendVideoNote(club.telegram, "club", "10", "sales-video"), /не найден/);
    assert.equal(calls.length, 0);
  });
  await t.test("new club visitor receives one video before onboarding text, also with deep link", async () => {
    for (const text of ["/start", "/start code", "/start@club_bot"]) {
      calls.length = 0;
      await club.handleUpdate(start(10, text));
      assert.equal(calls[0].method, "sendVideoNote");
      assert.equal(calls.filter(c => c.method === "sendVideoNote").length, 1);
      assert.equal(calls[1].method, "sendMessage");
    }
  });
  await t.test("sales bot uses its own video before tariff text", async () => {
    calls.length = 0;
    await sales.handleUpdate(start(20));
    const video = calls.find(c => c.method === "sendVideoNote");
    assert.ok(video);
    assert.match(String((video.payload.video_note as { source: string }).source), /sales\.mp4$/);
    assert.equal(calls[1].method, "sendMessage");
  });
  await t.test("blocked club member receives no video", async () => {
    calls.length = 0;
    await club.handleUpdate(start(88));
    assert.equal(calls.filter(c => c.method === "sendVideoNote").length, 0);
  });
  await t.test("Telegram video failure preserves greeting and records actionable error", async () => {
    failVideo = true; calls.length = 0;
    await sales.handleUpdate(start(20));
    assert.ok(calls.some(c => c.method === "sendMessage"));
    assert.ok((await prisma.botVideoAction.findUnique({ where: { botId_action: { botId: "sales", action: "start" } } }))?.lastError);
    failVideo = false;
  });
  await t.test("disabling rule applies without restarting bot", async () => {
    await prisma.botVideoAction.deleteMany({ where: { botId: "sales", action: "start" } });
    calls.length = 0; await sales.handleUpdate(start(20));
    assert.equal(calls.filter(c => c.method === "sendVideoNote").length, 0);
  });
  await t.test("tariff, application, payment and proof actions send configured videos", async () => {
    await prisma.tariff.create({ data: { id: "tariff", title: "Test", price: 100 } });
    await prisma.lead.updateMany({ where: { botId: "sales", telegramId: "20" }, data: { phone: "79999999999" } });
    for (const action of ["sales:root", "sales:tariff", "sales:apply", "sales:payment", "sales:proof"]) await prisma.botVideoAction.create({ data: { botId: "sales", action, videoNoteId: "sales-video" } });
    for (const [data, expected] of [["sales:root", 1], ["tar:tariff", 1], ["apply:tariff", 2], ["paid:tariff", 1], ["tar:missing", 0]] as const) {
      calls.length = 0; await sales.handleUpdate(callback(20, data));
      assert.equal(calls.filter(c => c.method === "sendVideoNote").length, expected, data);
    }
  });
  await t.test("club menu action respects membership middleware", async () => {
    await prisma.botVideoAction.create({ data: { botId: "club", action: "events", videoNoteId: "club-video" } });
    await prisma.user.create({ data: { telegramId: "30", firstName: "Member" } });
    calls.length = 0;
    const update = start(30, "🗓 Мероприятия");
    if ("message" in update && "text" in update.message) delete update.message.entities;
    await club.handleUpdate(update);
    assert.equal(calls.filter(c => c.method === "sendVideoNote").length, 1);
  });
});

test.after(async () => {
  Telegram.prototype.callApi = originalCall;
  await prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});
