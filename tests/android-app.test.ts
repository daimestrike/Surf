import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import path from "path";

// Каталог загрузок — рядом с базой: подменяем базу на временную папку
const root = mkdtempSync(path.join(tmpdir(), "wbsurf-android-"));
process.env.DATABASE_URL = `file:${path.join(root, "test.db")}`;
const appDir = path.join(root, "uploads", "app");

const publish = (meta: object, file?: { name: string; body: Buffer }) => {
  mkdirSync(appDir, { recursive: true });
  if (file) writeFileSync(path.join(appDir, file.name), file.body);
  writeFileSync(path.join(appDir, "android.json"), JSON.stringify(meta));
};

test.after(() => rmSync(root, { recursive: true, force: true }));

test("без выложенного APK — страница «скоро», ссылка на файл 404", async () => {
  const { currentRelease } = await import("../src/lib/android-app");
  const route = await import("../src/app/android/download/route");
  assert.equal(currentRelease(), null);
  assert.equal((await route.GET()).status, 404);
});

test("выложенный APK отдаётся файлом с версией в имени", async () => {
  const { currentRelease, formatSize, inviteText } = await import("../src/lib/android-app");
  const route = await import("../src/app/android/download/route");
  const body = Buffer.from("PK\u0003\u0004 fake apk");
  publish({ file: "Kvantum-1.0.1.apk", versionName: "1.0.1", versionCode: 2, size: 1, sha256: "x", publishedAt: "2026-11-16T05:00:00Z" },
    { name: "Kvantum-1.0.1.apk", body });

  const r = currentRelease();
  assert.equal(r?.versionName, "1.0.1");
  assert.equal(r?.size, body.length, "размер берём с диска, а не из json");

  const res = await route.GET();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/vnd.android.package-archive");
  assert.equal(res.headers.get("content-disposition"), 'attachment; filename="Kvantum-1.0.1.apk"');
  assert.equal(res.headers.get("cache-control"), "no-cache");
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), body);

  assert.equal(formatSize(3_931_080), "3,7 МБ");
  assert.equal(formatSize(900), "1 КБ");
  assert.match(inviteText("https://surf.bau4you.co/android"), /^Приложение клуба «Квантум» для Android:\nhttps:\/\/surf\.bau4you\.co\/android\n/);
});

test("android.json не выводит за пределы каталога и не отдаёт не-APK", async () => {
  const { currentRelease } = await import("../src/lib/android-app");
  writeFileSync(path.join(root, "secret.apk"), "x");
  publish({ file: "../../secret.apk", versionName: "9", versionCode: 9, size: 1, sha256: "x", publishedAt: "2026-11-16T05:00:00Z" });
  assert.equal(currentRelease(), null, "basename от ../../secret.apk — файла в uploads/app нет");
  publish({ file: "android.json", versionName: "9", versionCode: 9, size: 1, sha256: "x", publishedAt: "2026-11-16T05:00:00Z" });
  assert.equal(currentRelease(), null);
  // Файл указан, но пропал с диска
  publish({ file: "Kvantum-2.0.0.apk", versionName: "2.0.0", versionCode: 3, size: 1, sha256: "x", publishedAt: "2026-11-16T05:00:00Z" });
  assert.equal(currentRelease(), null);
  // Битый json
  writeFileSync(path.join(appDir, "android.json"), "{");
  assert.equal(currentRelease(), null);
});
