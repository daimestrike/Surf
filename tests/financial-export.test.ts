import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { financialWorkbook } from "../src/lib/financial-export";
import { mkdtemp, realpath, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { AsyncLocalStorage } from "node:async_hooks";

function sheet(bytes: ArrayBuffer | Uint8Array) {
  const workbook = XLSX.read(bytes, { type: "array", cellFormula: true });
  return workbook.Sheets[workbook.SheetNames[0]];
}

test("Excel сохраняет копейки и отрицательные суммы, итоги и текст вместо исполняемых формул", () => {
  const ws = sheet(financialWorkbook({ title: "Поступления", columns: ["Назначение", "Сумма, ₽"], rows: [["=HYPERLINK(\"https://example.invalid\")", 123.45], ["Возврат", -20.1]], amounts: [1] }));
  assert.equal(ws.B6.t, "n");
  assert.equal(ws.B6.v, 123.45);
  assert.equal(ws.B7.v, -20.1);
  assert.equal(ws.B8.v, 103.35);
  assert.equal(ws.B8.f, "SUM(B6:B7)");
  assert.equal(ws.A6.t, "s");
  assert.equal(ws.A6.f, undefined);
  assert.equal(ws["!autofilter"]?.ref, "A5:B7");
});

test("финансовая выгрузка: все страницы, выбранные строки, фильтры и актуальные права", async () => {
  const directory = await mkdtemp(path.join(await realpath(tmpdir()), "surf-export-test-"));
  const saved = process.env.DATABASE_URL;
  await writeFile(path.join(directory, "test.db"), "");
  process.env.DATABASE_URL = `file:${directory}/test.db`;
  const { prisma } = await import("../src/lib/prisma");
  try {
    await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: process.env });
    await prisma.admin.create({ data: { id: "root", name: "Root", email: "root@test.invalid", role: "super_admin", password: "test" } });
    await prisma.admin.create({ data: { id: "staff", name: "Staff", email: "staff@test.invalid", role: "assistant", sectionAccess: '["events"]', password: "test" } });
    for (let i = 0; i < 55; i++) await prisma.invoice.create({ data: { id: `i${i}`, number: `INV-${i}`, description: "Invoice", payerName: "Test", amountMinor: 12345 } });
    await prisma.invoice.create({ data: { id: "archived", number: "ARCHIVED", description: "Old", payerName: "Test", amountMinor: 99999, archived: true } });
    await prisma.bankTransaction.create({ data: { id: "tx", externalId: "tx-1", accountNumber: "40702810000000000001", amountMinor: 10101, bookedAt: new Date(), payerName: "Test", purpose: "Payment" } });
    Object.assign(globalThis, { AsyncLocalStorage });
    const { NextRequest } = await import("next/server");
    const { signToken } = await import("../src/lib/auth");
    const { createRequestStoreForAPI } = await import("next/dist/server/async-storage/request-store.js");
    const { createWorkStore } = await import("next/dist/server/async-storage/work-store.js");
    const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external.js");
    const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external.js");
    const { POST } = await import("../src/app/api/finance/export/route");
    const root = await signToken({ id: "root", email: "root@test.invalid", role: "super_admin" });
    const staff = await signToken({ id: "staff", email: "staff@test.invalid", role: "assistant" });
    const invoke = async (body: unknown, token?: string) => {
      const req = new NextRequest("http://panel.test/api/finance/export", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", ...(token ? { Cookie: `admin_token=${token}` } : {}) } });
      const store = createRequestStoreForAPI(req, { pathname: req.nextUrl.pathname, search: req.nextUrl.search }, { tags: [], expirationsByCacheKind: new Map() }, undefined, undefined);
      const work = createWorkStore({ page: "/api/finance/export/route", buildId: "test", deploymentId: "test", previouslyRevalidatedTags: [], renderOpts: { supportsDynamicResponse: true, cacheComponents: false, waitUntil: undefined, onClose: () => {}, onAfterTaskError: undefined, experimental: { isRoutePPREnabled: false, authInterrupts: false } } });
      return workAsyncStorage.run(work, () => workUnitAsyncStorage.run(store, () => POST(req)));
    };
    assert.equal((await invoke({ kind: "invoices" })).status, 401);
    assert.equal((await invoke({ kind: "invoices" }, staff)).status, 403);
    assert.equal((await invoke({ kind: "invoices", ids: [] }, root)).status, 400);
    const all = await invoke({ kind: "invoices", filter: "open" }, root);
    assert.equal(all.status, 200);
    assert.match(all.headers.get("Content-Type")!, /spreadsheetml/);
    const allSheet = sheet(await all.arrayBuffer());
    const allRows = XLSX.utils.sheet_to_json<unknown[]>(allSheet, { header: 1 });
    assert.equal(allRows.length, 61); // 5 строк заголовка + 55 счетов + итог.
    assert.equal(allRows.filter(row => String(row[0]).startsWith("INV-")).length, 55);
    const selected = await invoke({ kind: "invoices", ids: ["i0", "i54"] }, root);
    const selectedSheet = sheet(await selected.arrayBuffer());
    assert.equal(selectedSheet.G8.v, 246.9);
    assert.equal((await invoke({ kind: "invoices", filter: "open", ids: ["archived"] }, root)).status, 400);
    const bank = await invoke({ kind: "transactions", transactions: "unmatched" }, root);
    const bankSheet = sheet(await bank.arrayBuffer());
    assert.equal(bankSheet.G6.v, 101.01);
    assert.equal(bankSheet.I6.v, 101.01);
    // Это только выбор/чтение: статусы и суммы в базе не изменились.
    assert.equal((await prisma.invoice.findUniqueOrThrow({ where: { id: "i0" } })).status, "unpaid");
    assert.equal((await prisma.invoice.findUniqueOrThrow({ where: { id: "i0" } })).paidMinor, 0);
  } finally {
    await prisma.$disconnect(); await rm(directory, { recursive: true, force: true });
    if (saved === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = saved;
  }
});
