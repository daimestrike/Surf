import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync } from "node:fs";
import { prisma } from "../src/lib/prisma";
import { executeBroadcast } from "../src/lib/broadcast-engine";
import { parseImages, validateImages, MAX_BROADCAST_IMAGES } from "../src/lib/broadcast-images";
import { uploadPath, isUploadedImage } from "../src/lib/uploads";

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-broadcast-images-test[^/]*\.db$/);

// Мост бота подменён: тест видит, что панель просит отправить, и никому ничего не шлёт
const sent: Array<Record<string, unknown>> = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.endsWith("/health")) return new Response("ok");
  if (url.endsWith("/send")) {
    sent.push(JSON.parse(String(init?.body)));
    return Response.json({ ok: true });
  }
  throw new Error(`unexpected fetch ${url}`);
}) as typeof fetch;

const files = ["bi-test-1.png", "bi-test-2.png"];
for (const name of files) writeFileSync(uploadPath(name)!, "png");
const url = (name: string) => `/api/payment-image/${name}`;

async function broadcastWith(images: string[], message = "Привет") {
  const bot = await prisma.bot.upsert({
    where: { id: "bi-bot" }, update: {},
    create: { id: "bi-bot", displayName: "bi", token: "123:test", enabled: true },
  });
  return prisma.broadcast.create({
    data: {
      name: "t", message, botId: bot.id, images: JSON.stringify(images), recipientType: "custom",
      recipients: { create: [{ customTelegramId: "555" }] },
    },
  });
}

test.after(async () => {
  globalThis.fetch = originalFetch;
  for (const name of files) rmSync(uploadPath(name)!, { force: true });
  await prisma.$disconnect();
});

test("parseImages переживает мусор в базе", () => {
  assert.deepEqual(parseImages("[]"), []);
  assert.deepEqual(parseImages(null), []);
  assert.deepEqual(parseImages("не json"), []);
  assert.deepEqual(parseImages('["/a.png", 5, ""]'), ["/a.png"]);
});

test("validateImages: лимит альбома, дубли, чужие адреса", () => {
  const allowed = (u: string) => isUploadedImage(u);
  assert.deepEqual(validateImages(undefined, allowed), { ok: true, images: [] });
  assert.deepEqual(validateImages([url("a.png"), url("a.png")], allowed), { ok: true, images: [url("a.png")] });
  assert.equal(validateImages("x", allowed).ok, false);
  assert.equal(validateImages(["/etc/passwd"], allowed).ok, false);
  const many = Array.from({ length: MAX_BROADCAST_IMAGES + 1 }, (_, i) => url(`${i}.png`));
  assert.equal(validateImages(many, allowed).ok, false);
});

test("одна картинка уходит фото с текстом подписью", async () => {
  sent.length = 0;
  const b = await broadcastWith([url(files[0])]);
  const result = await executeBroadcast(b.id);
  assert.equal(result.sent, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, "Привет");
  assert.deepEqual(sent[0].photo, { path: uploadPath(files[0]) });
  assert.equal(sent[0].photos, undefined);
});

test("несколько картинок уходят альбомом в заданном порядке", async () => {
  sent.length = 0;
  const b = await broadcastWith([url(files[1]), url(files[0])]);
  await executeBroadcast(b.id);
  assert.deepEqual(sent[0].photos, [{ path: uploadPath(files[1]) }, { path: uploadPath(files[0]) }]);
  assert.equal(sent[0].photo, undefined);
});

test("без картинок — обычный текст, как раньше", async () => {
  sent.length = 0;
  const b = await broadcastWith([]);
  await executeBroadcast(b.id);
  assert.equal(sent[0].photo, undefined);
  assert.equal(sent[0].photos, undefined);
});

test("пропавший файл — рассылка не уходит одним текстом", async () => {
  sent.length = 0;
  const b = await broadcastWith([url(files[0]), url("missing-file.png")]);
  const result = await executeBroadcast(b.id);
  assert.equal(sent.length, 0);
  assert.equal(result.sent, 0);
  assert.equal(result.failed, 1);
  assert.match(result.errors[0], /загрузите её заново/);
});
