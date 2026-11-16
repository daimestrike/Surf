import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import https from "node:https";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import type { ClientRequest, IncomingMessage } from "node:http";
import type { PrismaClient, Invoice } from "@prisma/client";
import { MAX_MINOR, FinanceError, toMinor, financeDate, dateRange, purposeReferences, paymentState,
  type IncomingTransaction, type OneCSnapshot } from "../src/lib/finance/domain";

// Never accept DATABASE_URL from .env or the calling shell. Build the complete
// current schema in a newly created temporary directory before importing Prisma.
let temporaryDirectory = "";
let prisma: PrismaClient;
let service: typeof import("../src/lib/finance/service");
let db: typeof import("../src/lib/finance/db");
let alfa: typeof import("../src/lib/finance/alfa");
let onec: typeof import("../src/lib/finance/onec");
const actor = "finance-test@example.invalid";
const accountNumber = "40702810000000000001";
const originalEnvironment = { ...process.env };
const externalFetch = globalThis.fetch;
const externalHttpsRequest = https.request;

test.before(async () => {
  const temporaryRoot = await realpath(tmpdir());
  temporaryDirectory = await mkdtemp(path.join(temporaryRoot, "wbsurf-finance-test-"));
  const databasePath = path.join(temporaryDirectory, "finance.db");
  assert.equal(path.dirname(databasePath), temporaryDirectory);
  assert.ok(temporaryDirectory.startsWith(`${temporaryRoot}${path.sep}wbsurf-finance-test-`));
  assert.ok(!databasePath.startsWith(path.resolve("prisma")), "The real database must never be used");
  await writeFile(databasePath, "", { flag: "wx" });
  process.env.DATABASE_URL = `file:${databasePath}`;
  process.env.FINANCE_ENCRYPTION_KEY = "a1".repeat(32);
  process.env.JWT_SECRET = "isolated-finance-test-jwt-secret";
  process.env.ONEC_ODATA_URL = "https://onec.example.invalid/test/odata/standard.odata/";
  process.env.ONEC_ODATA_USERNAME = "test";
  process.env.ONEC_ODATA_PASSWORD = "test";
  process.env.ONEC_ORGANIZATION_ID = "11111111-1111-4111-a111-111111111111";
  process.env.ALFA_ENVIRONMENT = "sandbox";
  process.env.ALFA_CLIENT_ID = "synthetic-client";
  process.env.ALFA_CLIENT_SECRET = "synthetic-secret";
  process.env.ALFA_ACCOUNT_NUMBER = accountNumber;
  process.env.ALFA_REDIRECT_URI = "https://crm.example.invalid/api/finance/alfa/callback";
  process.env.ALFA_TLS_CERT_PATH = path.join(temporaryDirectory, "synthetic-cert.pem");
  process.env.ALFA_TLS_KEY_PATH = path.join(temporaryDirectory, "synthetic-key.pem");
  await writeFile(process.env.ALFA_TLS_CERT_PATH, "synthetic certificate, intercepted HTTPS only");
  await writeFile(process.env.ALFA_TLS_KEY_PATH, "synthetic key, intercepted HTTPS only");
  await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--schema", path.resolve("prisma/schema.prisma")], {
    cwd: path.resolve("."), env: { ...process.env }, timeout: 60_000, maxBuffer: 1_000_000,
  });
  ({ prisma } = await import("../src/lib/prisma"));
  service = await import("../src/lib/finance/service");
  db = await import("../src/lib/finance/db");
  alfa = await import("../src/lib/finance/alfa");
  onec = await import("../src/lib/finance/onec");
  await db.ensureConnections();
  // Tests must not reach bank, 1C, Telegram or any other external service.
  globalThis.fetch = async () => { throw new Error("Unexpected external fetch in finance tests"); };
  https.request = (() => { throw new Error("Unexpected external HTTPS request in finance tests"); }) as typeof https.request;
});

test.after(async () => {
  globalThis.fetch = externalFetch;
  https.request = externalHttpsRequest;
  if (prisma) await prisma.$disconnect();
  if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true });
  for (const key of Object.keys(process.env)) if (!(key in originalEnvironment)) delete process.env[key];
  Object.assign(process.env, originalEnvironment);
});

let serial = 0;
async function resident(inn: string | null = null) {
  return prisma.user.create({ data: { firstName: `Резидент ${++serial}`, inn, status: "active" } });
}
async function invoice(userId: string, amount = "100.00", extra: Record<string, unknown> = {}) {
  return service.createInvoice({ userId, amount, description: `Членство ${++serial}`, ...extra }, actor);
}
function bankRow(externalId: string, amountMinor: number, purpose = "Неидентифицированный платеж", payerInn: string | null = null): IncomingTransaction {
  return { externalId, accountNumber, amountMinor, bookedAt: "2026-10-01T10:30:00", payerName: "Плательщик", payerInn, purpose };
}
async function storedTransaction(externalId: string) {
  return prisma.bankTransaction.findUniqueOrThrow({ where: { accountNumber_externalId: { accountNumber, externalId } } });
}
function snapshot(target: Invoice, extra: Partial<OneCSnapshot> = {}): OneCSnapshot {
  return { id: onec.invoiceGuid(target.id), number: `0000-${++serial}`, localId: target.id, amountMinor: target.amountMinor,
    paidMinor: target.bankPaidMinor, issuedAt: "2026-10-01T10:30:00", dueAt: null,
    archived: false, archiveReason: null, payerName: target.payerName, payerInn: target.payerInn,
    description: target.description, ...extra } as OneCSnapshot;
}
const conflict = (error: unknown) => error instanceof FinanceError && error.status === 409;

function interceptHttps(t: TestContext, respond: (url: URL, method: string, body: string | undefined) => { status?: number; body: string }) {
  t.mock.method(https, "request", ((url: URL, options: { method?: string }, callback: (response: IncomingMessage) => void) => {
    const request = new EventEmitter() as ClientRequest;
    request.destroy = (() => { request.emit("close"); return request; }) as typeof request.destroy;
    request.end = ((body?: string) => {
      queueMicrotask(() => {
        try {
          const reply = respond(new URL(url), options.method || "GET", body);
          const response = Readable.from([Buffer.from(reply.body)]) as IncomingMessage;
          response.statusCode = reply.status || 200;
          response.once("end", () => request.emit("close"));
          callback(response);
        } catch (error) { request.emit("error", error); request.emit("close"); }
      });
      return request;
    }) as typeof request.end;
    return request;
  }) as typeof https.request);
}

// A fixed service metadata fixture exercises the real metadata validation and
// HTTP request path when a new invoice is created from an accounting template.
const exportMetadataFixture = `<Schema>${Object.entries({
  Document_СчетНаОплатуПокупателю: ["Ref_Key", "Number", "Date", "DeletionMark", "Организация_Key", "СуммаДокумента", "Контрагент_Key", "Комментарий", "Товары", "ВалютаДокумента_Key", "Описание", "СрокОплаты"],
  Catalog_Контрагенты: ["Ref_Key", "ИНН", "Description", "DeletionMark"],
  Catalog_Валюты: ["Ref_Key", "Code"],
  Document_ПоступлениеНаРасчетныйСчет: ["Ref_Key", "Posted", "DeletionMark", "Организация_Key", "РасшифровкаПлатежа"],
  Document_ПриходныйКассовыйОрдер: ["Ref_Key", "Posted", "DeletionMark", "Организация_Key", "РасшифровкаПлатежа"],
  Document_СписаниеСРасчетногоСчета: ["Ref_Key", "Posted", "DeletionMark", "Организация_Key", "РасшифровкаПлатежа", "ВидОперации"],
  Document_РасходныйКассовыйОрдер: ["Ref_Key", "Posted", "DeletionMark", "Организация_Key", "РасшифровкаПлатежа", "ВидОперации"],
}).map(([entity, fields]) => `<EntityType Name="${entity}">${fields.map(field => `<Property Name="${field}"/>`).join("")}</EntityType>`).join("")}${[
  "Document_ПоступлениеНаРасчетныйСчет", "Document_ПриходныйКассовыйОрдер", "Document_СписаниеСРасчетногоСчета", "Document_РасходныйКассовыйОрдер",
].map(entity => `<ComplexType Name="${entity}_РасшифровкаПлатежа_RowType"><Property Name="СуммаПлатежа"/><Property Name="СчетНаОплату_Key"/></ComplexType>`).join("")}</Schema>`;

test("decimal amounts preserve kopecks and reject unsupported precision, negatives and bounds", () => {
  assert.equal(toMinor("1 234,56"), 123456);
  assert.equal(toMinor("0.01"), 1);
  assert.equal(toMinor("20 000 000.00"), MAX_MINOR);
  assert.equal(toMinor(123.45), 12345);
  for (const value of ["-1", "1.001", "1e3", "20 000 000.01", NaN, Infinity, {}, ""]) {
    assert.throws(() => toMinor(value), FinanceError, String(value));
  }
});

test("Moscow timestamps and calendar dates are independent of the host timezone", () => {
  assert.equal(financeDate("2026-10-01").toISOString(), "2026-09-30T21:00:00.000Z");
  assert.equal(financeDate("2026-10-01T10:30:00").toISOString(), "2026-10-01T07:30:00.000Z");
  assert.equal(financeDate("2026-10-01T10:30:00Z").toISOString(), "2026-10-01T10:30:00.000Z");
  for (const value of ["2026-02-30", "2026-02-30T10:30:00", "not-a-date"]) assert.throws(() => financeDate(value), FinanceError);
  assert.equal(dateRange("2026-10-01", "2026-10-31").length, 31);
  for (const [from, until] of [["2026-02-30", "2026-03-01"], ["2026-10-02", "2026-10-01"], ["2026-10-01", "2026-11-01"]]) {
    assert.throws(() => dateRange(from, until), FinanceError);
  }
});

test("invoice references require boundaries and do not mistake dates or times for invoice numbers", () => {
  assert.deepEqual(purposeReferences("Оплата по счету №12, договор 34", ["12", "312"]), ["12"]);
  assert.deepEqual(purposeReferences("ИНН 7812123456, счёт 312", ["12"]), []);
  assert.deepEqual(purposeReferences("Дата 2026-10-12, время 12:30, от 12.10.2026", ["12"]), []);
  assert.deepEqual(purposeReferences("Оплата по счёту КВ-2026-A.B", ["КВ-2026-A.B"]), ["КВ-2026-A.B"]);
});

test("bank CREDIT is incoming and DEBIT or non-ruble operations are not resident receipts", () => {
  const raw = { transactionId: "normalize-1", direction: "CREDIT", operationDate: "2026-10-01", paymentPurpose: "Оплата",
    amount: { amount: "123.45", currencyName: "RUB" }, rurTransfer: { payerName: "ООО Резидент", payerInn: "7712345678" } };
  assert.equal(alfa.normalizeAlfaTransaction(raw, accountNumber)?.amountMinor, 12345);
  assert.equal(alfa.normalizeAlfaTransaction({ ...raw, direction: "DEBIT" }, accountNumber), null);
  assert.equal(alfa.normalizeAlfaTransaction({ ...raw, amount: { amount: "123.45", currencyName: "USD" } }, accountNumber), null);
  assert.equal(alfa.normalizeAlfaTransaction({ direction: "DEBIT" }, accountNumber), null);
  assert.equal(alfa.normalizeAlfaTransaction({ direction: "CREDIT", amount: { currencyName: "USD" } }, accountNumber), null);
  assert.deepEqual(alfa.normalizeAlfaTransaction({ ...raw, paymentPurpose: null, rurTransfer: null }, accountNumber), {
    externalId: raw.transactionId, accountNumber, amountMinor: 12345, bookedAt: raw.operationDate, payerName: "", payerInn: null, purpose: "",
  });
  assert.throws(() => alfa.normalizeAlfaTransaction({ ...raw, direction: "UNKNOWN" }, accountNumber), FinanceError);
});

test("bank statements use the current official endpoint and read all pages without following a supplied host", async t => {
  const { encryptSecret } = await import("../src/lib/finance/security");
  await prisma.financeConnection.update({ where: { id: "alfa" }, data: { tokenCipher: encryptSecret({ access_token: "synthetic-access" }), tokenExpiresAt: new Date(Date.now() + 3600_000) } });
  const pages: string[] = [];
  interceptHttps(t, url => {
    assert.equal(url.origin, "https://sandbox.alfabank.ru");
    assert.equal(url.pathname, "/api/jp/v1/statement/transactions");
    assert.equal(url.searchParams.get("accountNumber"), accountNumber);
    assert.equal(url.searchParams.get("statementDate"), "2026-10-01");
    const page = url.searchParams.get("page")!; pages.push(page);
    return { body: JSON.stringify({ transactions: [{ transactionId: `bank-page-${page}`, direction: "CREDIT", operationDate: "2026-10-01", amount: { amount: "25.50", currencyName: "RUR" } }],
      _links: page === "1" ? [{ rel: "next", href: "https://untrusted.example.invalid/steal?page=2" }] : [] }) };
  });
  const rows = await alfa.fetchAlfaDay("2026-10-01", async () => {});
  assert.deepEqual(pages, ["1", "2"]); assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => row.amountMinor), [2550, 2550]);
});

test("bank and accounting mirror payments rather than sum them", () => {
  assert.equal(paymentState(10000, 10000, 10000).paidMinor, 10000);
  assert.equal(paymentState(10000, 5000, 10000).paidMinor, 10000);
  assert.equal(paymentState(10000, 5000, 10000).discrepancy, true);
});

test("duplicate bank imports are idempotent through partial, paid and overpaid states", async () => {
  const user = await resident(), target = await invoice(user.id);
  const purpose = `Оплата по счету ${target.number}`;
  const first = bankRow("partial-first", 4000, purpose);
  assert.equal((await service.importBankDay([first])).matched, 1);
  assert.equal((await prisma.invoice.findUniqueOrThrow({ where: { id: target.id } })).status, "partial");
  assert.equal((await service.importBankDay([first])).matched, 0);
  assert.equal(await prisma.payment.count({ where: { userId: user.id } }), 1);
  await service.importBankDay([bankRow("partial-second", 6000, purpose)]);
  let current = await prisma.invoice.findUniqueOrThrow({ where: { id: target.id } });
  assert.equal(current.status, "paid"); assert.equal(current.paidMinor, 10000);
  const reflected = snapshot(current, { paidMinor: 10000 });
  await service.importOneCSnapshots([reflected]);
  await service.importOneCSnapshots([reflected]);
  current = await prisma.invoice.findUniqueOrThrow({ where: { id: target.id } });
  assert.equal(current.paidMinor, 10000); assert.equal(current.bankPaidMinor, 10000);
  await service.importBankDay([bankRow("partial-overpay", 1000, purpose)]);
  current = await prisma.invoice.findUniqueOrThrow({ where: { id: target.id } });
  assert.equal(current.status, "overpaid"); assert.equal(current.paidMinor, 11000);
  await assert.rejects(service.importBankDay([{ ...first, amountMinor: 9999 }]), conflict);
  assert.equal((await storedTransaction("partial-first")).amountMinor, 4000);
});

test("ambiguous or absent references remain unmatched and matching is not based on name or amount", async () => {
  const user = await resident("7712345680"), a = await invoice(user.id), b = await invoice(user.id);
  await service.importBankDay([bankRow("ambiguous", 10000, `Оплата счетов ${a.number} и ${b.number}`, user.inn), bankRow("no-reference", 10000, "Членство", user.inn)]);
  for (const externalId of ["ambiguous", "no-reference"]) {
    const row = await storedTransaction(externalId);
    assert.equal(await prisma.invoiceAllocation.count({ where: { transactionId: row.id } }), 0);
    assert.ok(row.matchNote);
  }
});

test("local invoice marker does not match a longer identifier", async () => {
  const user = await resident();
  await prisma.invoice.create({ data: { id: "marker-abc", number: "LOCAL-MARKER-ABC", userId: user.id,
    description: "Проверка границы", amountMinor: 10000, payerName: "Резидент" } });
  await service.importBankDay([bankRow("marker-prefix", 10000, "WBSURF:marker-abcd")]);
  assert.equal(await prisma.invoiceAllocation.count({ where: { transactionId: (await storedTransaction("marker-prefix")).id } }), 0);
  await service.importBankDay([bankRow("marker-exact", 10000, "WBSURF:marker-abc")]);
  assert.equal(await prisma.invoiceAllocation.count({ where: { transactionId: (await storedTransaction("marker-exact")).id } }), 1);
});

test("1C archive and restoration preserve bank evidence, allocations and existing payment history", async () => {
  const user = await resident(), target = await invoice(user.id);
  await service.importBankDay([bankRow("archive-bank", 10000, `WBSURF:${target.id}`)]);
  const current = await prisma.invoice.findUniqueOrThrow({ where: { id: target.id } });
  const state = snapshot(current, { paidMinor: 10000 });
  await service.importOneCSnapshots([{ ...state, archived: true, archiveReason: "Пометка удаления в 1С" }]);
  let archived = await prisma.invoice.findUniqueOrThrow({ where: { id: target.id } });
  assert.equal(archived.archived, true); assert.equal(archived.status, "paid"); assert.equal(archived.bankPaidMinor, 10000);
  assert.equal(await prisma.invoiceAllocation.count({ where: { invoiceId: target.id } }), 1);
  assert.equal(await prisma.payment.count({ where: { userId: user.id, status: "success" } }), 1);
  await assert.rejects(service.allocateTransaction((await storedTransaction("archive-bank")).id, target.id, 10000, actor), conflict);
  await service.importOneCSnapshots([{ ...state, archived: false, archiveReason: null }]);
  archived = await prisma.invoice.findUniqueOrThrow({ where: { id: target.id } });
  assert.equal(archived.archived, false); assert.equal(archived.paidMinor, 10000);
  assert.equal(await prisma.bankTransaction.count({ where: { externalId: "archive-bank" } }), 1);
  assert.equal(await prisma.financeAudit.count({ where: { entityId: target.id, action: "onec_updated" } }), 2);
});

test("accounting with a mapped due date can clear an outdated local due date", async () => {
  const user = await resident(), target = await invoice(user.id, "100.00", { dueDate: "2026-10-15" });
  assert.ok(target.dueAt);
  await service.importOneCSnapshots([snapshot(target, { dueKnown: true, dueAt: null })]);
  assert.equal((await prisma.invoice.findUniqueOrThrow({ where: { id: target.id } })).dueAt, null);
});

test("accounting without a due date field preserves the manually entered due date", async () => {
  const user = await resident(), target = await invoice(user.id, "100.00", { dueDate: "2026-10-15" });
  await service.importOneCSnapshots([snapshot(target, { dueKnown: false, dueAt: null })]);
  assert.equal((await prisma.invoice.findUniqueOrThrow({ where: { id: target.id } })).dueAt?.toISOString(), target.dueAt?.toISOString());
});

test("new accounting invoices link residents only by a unique INN", async () => {
  const unique = await resident("7712345690");
  await resident("7712345691"); await resident("7712345691");
  const rows = [unique.inn, "7712345691", null].map((payerInn, index) => ({
    id: onec.invoiceGuid(`new-accounting-${index}`), number: `1C-${index}`, localId: null, amountMinor: 10000,
    paidMinor: 0, issuedAt: "2026-10-01", dueAt: null, archived: false, archiveReason: null,
    payerName: unique.firstName, payerInn, description: "Счет из 1С",
  }));
  await service.importOneCSnapshots(rows as OneCSnapshot[]);
  for (let index = 0; index < rows.length; index++) {
    const current = await prisma.invoice.findUniqueOrThrow({ where: { oneCId: rows[index].id } });
    assert.equal(current.userId, index === 0 ? unique.id : null);
  }
});

test("manual splits enforce available amount and one resident while permitting allocation updates", async () => {
  const user = await resident(), other = await resident();
  const a = await invoice(user.id), b = await invoice(user.id), foreign = await invoice(other.id);
  await service.importBankDay([bankRow("manual-split", 10000)]);
  const row = await storedTransaction("manual-split");
  await service.allocateTransaction(row.id, a.id, 6000, actor);
  await assert.rejects(service.allocateTransaction(row.id, b.id, 4001, actor), conflict);
  await assert.rejects(service.allocateTransaction(row.id, foreign.id, 1, actor), conflict);
  await assert.rejects(service.allocateTransaction(row.id, b.id, -1, actor), conflict);
  await assert.rejects(service.allocateTransaction(row.id, b.id, 1.5, actor), conflict);
  await service.allocateTransaction(row.id, b.id, 4000, actor);
  await service.allocateTransaction(row.id, a.id, 5000, actor);
  assert.equal(await prisma.invoiceAllocation.count({ where: { transactionId: row.id } }), 2);
  const legacy = await prisma.payment.findUniqueOrThrow({ where: { externalId: `alfa-business:${accountNumber}:manual-split` } });
  assert.equal(legacy.userId, user.id); assert.equal(legacy.amount, 90);
  await assert.rejects(service.linkInvoiceUser(a.id, other.id, actor), conflict);
});

test("full payment extends membership once; repeats and corrections do not roll it back", async () => {
  const user = await resident();
  await prisma.user.update({ where: { id: user.id }, data: { paidUntil: new Date("2030-01-31T20:59:00Z") } });
  const target = await invoice(user.id, "100.00", { membershipMonths: 1, autoExtendMembership: true });
  const row = bankRow("membership-full", 10000, `WBSURF:${target.id}`);
  await service.importBankDay([row]); await service.importBankDay([row]); await service.rematchTransactions();
  const current = await prisma.invoice.findUniqueOrThrow({ where: { id: target.id } });
  await service.importOneCSnapshots([snapshot(current, { paidMinor: 10000 })]);
  const extended = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  assert.equal(extended.paidUntil?.toISOString(), "2030-02-28T20:59:00.000Z");
  assert.equal(await prisma.membershipLog.count({ where: { userId: user.id, source: "finance" } }), 1);
  await service.removeAllocation((await storedTransaction("membership-full")).id, target.id, actor);
  await service.importOneCSnapshots([snapshot(current, { paidMinor: 0 })]);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).paidUntil?.toISOString(), extended.paidUntil?.toISOString());
  assert.equal(await prisma.membershipLog.count({ where: { userId: user.id } }), 1);
  assert.ok((await prisma.invoice.findUniqueOrThrow({ where: { id: target.id } })).membershipAppliedAt);
});

test("disputed accounting totals and archived invoices do not auto extend membership", async () => {
  const user = await resident(), target = await invoice(user.id, "100.00", { membershipMonths: 1, autoExtendMembership: true });
  await service.importOneCSnapshots([snapshot(target, { paidMinor: 5000 })]);
  await service.importBankDay([bankRow("membership-disputed", 10000, `WBSURF:${target.id}`)]);
  assert.equal(await prisma.membershipLog.count({ where: { userId: user.id } }), 0);
  const current = await prisma.invoice.findUniqueOrThrow({ where: { id: target.id } });
  await service.importOneCSnapshots([snapshot(current, { paidMinor: 10000, archived: true, archiveReason: "Архив в 1С" })]);
  assert.equal(await prisma.membershipLog.count({ where: { userId: user.id } }), 0);
});

test("zeroed accounting invoices never grant membership without an actual payment", async () => {
  const user = await resident(), target = await invoice(user.id, "100.00", { membershipMonths: 1, autoExtendMembership: true });
  await service.importOneCSnapshots([snapshot(target, { amountMinor: 0, paidMinor: 0 })]);
  assert.equal(await prisma.membershipLog.count({ where: { userId: user.id } }), 0);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).paidUntil, null);
});

test("accounting refunds reduce confirmed gross bank payments once on repeated snapshots", async () => {
  const user = await resident(), target = await invoice(user.id);
  await service.importBankDay([bankRow("refund-gross", 10000, `WBSURF:${target.id}`)]);
  const current = await prisma.invoice.findUniqueOrThrow({ where: { id: target.id } });
  const reflected = snapshot(current, { paidMinor: 7000, refundMinor: 3000 } as Partial<OneCSnapshot>);
  await service.importOneCSnapshots([reflected]); await service.importOneCSnapshots([reflected]);
  const updated = await prisma.invoice.findUniqueOrThrow({ where: { id: target.id } });
  assert.equal(updated.bankPaidMinor, 10000); assert.equal(updated.paidMinor, 7000); assert.equal(updated.status, "partial");
  assert.equal(await prisma.bankTransaction.count({ where: { externalId: "refund-gross" } }), 1);
});

test("malformed accounting batches are rejected atomically", async () => {
  const user = await resident(), target = await invoice(user.id), state = snapshot(target, { paidMinor: 10000 });
  await assert.rejects(service.importOneCSnapshots([state, { ...state, id: onec.invoiceGuid("invalid-amount"), amountMinor: -1 }]));
  const current = await prisma.invoice.findUniqueOrThrow({ where: { id: target.id } });
  assert.equal(current.oneCId, null); assert.equal(current.paidMinor, 0);
});

test("accounting local markers cannot associate another payer's document with a resident invoice", async () => {
  const user = await resident("7712345710"), target = await invoice(user.id);
  await assert.rejects(service.importOneCSnapshots([snapshot(target, { payerInn: "7712345711", paidMinor: 10000 })]), conflict);
  const current = await prisma.invoice.findUniqueOrThrow({ where: { id: target.id } });
  assert.equal(current.oneCId, null); assert.equal(current.paidMinor, 0);
});

test("finance lease excludes a concurrent worker, renews and releases after failure", async () => {
  let release!: () => void;
  let announce!: () => void;
  const started = new Promise<void>(resolve => { announce = resolve; });
  const hold = new Promise<void>(resolve => { release = resolve; });
  const first = db.withFinanceLease("test-concurrent", async renew => { await renew(); announce(); await hold; return "first"; });
  await started;
  try { await assert.rejects(db.withFinanceLease("test-concurrent", async () => "second"), conflict); }
  finally { release(); }
  assert.equal(await first, "first");
  await assert.rejects(db.withFinanceLease("test-concurrent", async () => { throw new Error("Test worker failure"); }), /Test worker failure/);
  assert.equal(await db.withFinanceLease("test-concurrent", async () => "recovered"), "recovered");
});

test("expired leases are recovered and an expired owner cannot renew or clear the new lease", async () => {
  await prisma.financeLease.create({ data: { id: "test-expired", owner: "dead-worker", expiresAt: new Date(0) } });
  await db.withFinanceLease("test-expired", async renew => {
    await prisma.financeLease.update({ where: { id: "test-expired" }, data: { expiresAt: new Date(0) } });
    await assert.rejects(renew(), conflict);
    await db.withFinanceLease("test-expired", async () => {
      const reclaimed = await prisma.financeLease.findUniqueOrThrow({ where: { id: "test-expired" } });
      assert.notEqual(reclaimed.owner, "dead-worker");
    });
  });
  assert.equal(await db.withFinanceLease("test-expired", async () => true), true);
});

test("encrypted tokens reject tampering and the wrong encryption key", async () => {
  const { encryptSecret, decryptSecret } = await import("../src/lib/finance/security");
  const value = { access_token: "synthetic-token", refresh_token: "synthetic-refresh" };
  const encrypted = encryptSecret(value);
  assert.deepEqual(decryptSecret(encrypted), value);
  assert.ok(!encrypted.includes(value.access_token));
  const parts = encrypted.split("."), tag = Buffer.from(parts[1], "base64url"); tag[0] ^= 1; parts[1] = tag.toString("base64url");
  assert.throws(() => decryptSecret(parts.join(".")), FinanceError);
  process.env.FINANCE_ENCRYPTION_KEY = "b2".repeat(32);
  try { assert.throws(() => decryptSecret(encrypted), FinanceError); }
  finally { process.env.FINANCE_ENCRYPTION_KEY = "a1".repeat(32); }
});

test("accounting snapshot includes posted receipts, refunds and deletion marks using external fixtures", async () => {
  const invoiceId = onec.invoiceGuid("connector-fixture");
  const payerId = onec.invoiceGuid("connector-payer");
  const filters: string[] = [];
  class FixtureClient extends onec.OneCClient {
    async checkMetadata() {}
    async list(entity: string, filter?: string): Promise<Record<string, unknown>[]> {
      filters.push(filter || "");
      if (entity === onec.DEFAULT_ONEC_MAPPING.invoiceEntity) return [{ Ref_Key: invoiceId, Number: "000001", Date: "2026-10-01T10:30:00", DeletionMark: true,
        Организация_Key: process.env.ONEC_ORGANIZATION_ID, Контрагент_Key: payerId, ВалютаДокумента_Key: onec.invoiceGuid("currency-rub"),
        СуммаДокумента: "100.00", Комментарий: "WBSURF:connector-fixture\nЧленство", СрокОплаты: "0001-01-01T00:00:00" }];
      if (entity === "Document_ПоступлениеНаРасчетныйСчет") return [{ РасшифровкаПлатежа: [{ СчетНаОплату_Key: invoiceId, СуммаПлатежа: "100.00" }] }];
      if (entity === "Document_СписаниеСРасчетногоСчета") return [{ РасшифровкаПлатежа: [{ СчетНаОплату_Key: invoiceId, СуммаПлатежа: "30.00" }] }];
      return [];
    }
    async get(entity: string): Promise<Record<string, unknown>> {
      if (entity === "Catalog_Валюты") return { Code: "643", Description: "Российский рубль" };
      return { Ref_Key: payerId, Description: "Резидент", ИНН: "7712345678" };
    }
  }
  const rows = await new FixtureClient(onec.DEFAULT_ONEC_MAPPING).snapshots();
  assert.equal(rows.length, 1); assert.equal(rows[0].paidMinor, 7000); assert.equal(rows[0].archived, true);
  assert.equal(rows[0].refundMinor, 3000);
  assert.equal(rows[0].localId, "connector-fixture");
  assert.ok(filters.slice(1).every(filter => filter.includes("Posted eq true and DeletionMark eq false")));
  assert.ok(filters.some(filter => filter.includes("ВозвратПокупателю")));
  const withDue = await new FixtureClient({ ...onec.DEFAULT_ONEC_MAPPING, dueField: "СрокОплаты" }).snapshots();
  assert.equal(withDue[0].dueKnown, true); assert.equal(withDue[0].dueAt, null);
});

test("OData metadata missing required fields rejects before reading invoices or payments", async t => {
  const requests: string[] = [];
  interceptHttps(t, url => {
    requests.push(url.pathname);
    return { body: '<Schema><EntityType Name="Document_СчетНаОплатуПокупателю"><Property Name="Ref_Key"/></EntityType></Schema>' };
  });
  await assert.rejects(new onec.OneCClient(onec.DEFAULT_ONEC_MAPPING).snapshots(), error => error instanceof FinanceError && error.status === 503);
  assert.equal(requests.length, 1);
  assert.ok(requests[0].endsWith("/$metadata"));
});

test("OData repeating a full page fails rather than counting the same documents twice", async t => {
  const offsets: string[] = [];
  const page = Array.from({ length: 500 }, (_, index) => ({ Ref_Key: onec.invoiceGuid(`pagination-${index}`) }));
  interceptHttps(t, url => {
    offsets.push(url.searchParams.get("$skip") || "");
    assert.equal(url.searchParams.get("$orderby"), "Ref_Key");
    return { body: JSON.stringify({ value: page }) };
  });
  await assert.rejects(new onec.OneCClient(onec.DEFAULT_ONEC_MAPPING).list(onec.DEFAULT_ONEC_MAPPING.invoiceEntity),
    error => error instanceof FinanceError && error.status === 502);
  assert.deepEqual(offsets, ["0", "500"]);
});

test("foreign currency accounting invoices are excluded from ruble reconciliation", async () => {
  const foreignId = onec.invoiceGuid("foreign-currency-invoice"), rubId = onec.invoiceGuid("rub-currency-invoice");
  const rubCurrency = onec.invoiceGuid("currency-rub"), foreignCurrency = onec.invoiceGuid("currency-usd");
  class FixtureClient extends onec.OneCClient {
    async checkMetadata() {}
    async list(entity: string): Promise<Record<string, unknown>[]> {
      if (entity !== onec.DEFAULT_ONEC_MAPPING.invoiceEntity) return [];
      return [foreignId, rubId].map((id, index) => ({ Ref_Key: id, Number: `0000${index}`, Date: "2026-10-01T10:30:00", DeletionMark: false,
        Организация_Key: process.env.ONEC_ORGANIZATION_ID, Контрагент_Key: onec.invoiceGuid("currency-payer"),
        ВалютаДокумента_Key: index === 0 ? foreignCurrency : rubCurrency, СуммаДокумента: "100.00", Комментарий: "Членство" }));
    }
    async get(entity: string, id: string): Promise<Record<string, unknown>> {
      if (entity === onec.DEFAULT_ONEC_MAPPING.currencyEntity) return { Code: id === rubCurrency ? "643" : "840" };
      return { Description: "Резидент", ИНН: "7712345678" };
    }
  }
  const rows = await new FixtureClient(onec.DEFAULT_ONEC_MAPPING).snapshots();
  assert.equal(rows.length, 1); assert.equal(rows[0].id, rubId);
});

test("new accounting export builds a ruble invoice with the resident's contract without mutating its template", async t => {
  const user = await resident("7712345800"), target = await invoice(user.id, "123.45", { dueDate: "2026-10-20" });
  const id = onec.invoiceGuid(target.id), templateId = onec.invoiceGuid("export-template");
  const expectedIds = new Set([id]);
  const payerId = onec.invoiceGuid("export-resident"), contractId = onec.invoiceGuid("export-contract"), currencyId = onec.invoiceGuid("export-rub");
  const priorTemplate = process.env.ONEC_INVOICE_TEMPLATE_ID;
  process.env.ONEC_INVOICE_TEMPLATE_ID = templateId;
  t.after(() => { if (priorTemplate === undefined) delete process.env.ONEC_INVOICE_TEMPLATE_ID; else process.env.ONEC_INVOICE_TEMPLATE_ID = priorTemplate; });
  const template = { Ref_Key: templateId, Number: "TEMPLATE-0001", Date: "2020-01-01T12:00:00", Posted: true, DeletionMark: false,
    DataVersion: "template-version", "odata.metadata": "server metadata", "Контрагент@navigationLinkUrl": "old-document/Контрагент", Организация_Key: process.env.ONEC_ORGANIZATION_ID,
    Контрагент_Key: onec.invoiceGuid("template-payer"), ДоговорКонтрагента_Key: onec.invoiceGuid("template-contract"), ВалютаДокумента_Key: currencyId,
    СуммаДокумента: 500, Комментарий: "Approved accounting template", Описание: "Образец услуги", СрокОплаты: "2020-01-15T00:00:00",
    Товары: [{ LineNumber: 9, Номенклатура_Key: onec.invoiceGuid("export-service"), Содержание: "Услуга клуба", Количество: 2, Цена: 250,
      Сумма: 500, СуммаНДС: 0, СтавкаНДС: "БезНДС", DataVersion: "row-version", "odata.metadata": "row metadata", "Номенклатура@odata.navigationLinkUrl": "old-row/Номенклатура" }] };
  let posted: Record<string, unknown> | null = null;
  const requests: { resource: string; method: string }[] = [];
  interceptHttps(t, (url, method, body) => {
    const resource = decodeURIComponent(url.pathname.split("/odata/standard.odata/")[1]);
    requests.push({ resource, method });
    if (resource === "$metadata") return { body: exportMetadataFixture };
    if ([...expectedIds].some(documentId => resource === `Document_СчетНаОплатуПокупателю(guid'${documentId}')`)) return { status: 404, body: "{}" };
    if (resource === `Document_СчетНаОплатуПокупателю(guid'${templateId}')`) return { body: JSON.stringify(template) };
    if (resource === `Catalog_Валюты(guid'${currencyId}')`) return { body: JSON.stringify({ Ref_Key: currencyId, Code: "643" }) };
    if (resource === "Catalog_Контрагенты") {
      assert.equal(url.searchParams.get("$filter"), `ИНН eq '${user.inn}' and DeletionMark eq false`);
      return { body: JSON.stringify({ value: [{ Ref_Key: payerId, ИНН: user.inn, DeletionMark: false }] }) };
    }
    if (resource === "Catalog_ДоговорыКонтрагентов") {
      assert.equal(url.searchParams.get("$filter"), `Owner_Key eq guid'${payerId}' and Организация_Key eq guid'${process.env.ONEC_ORGANIZATION_ID}' and DeletionMark eq false`);
      return { body: JSON.stringify({ value: [{ Ref_Key: contractId }] }) };
    }
    assert.equal(resource, "Document_СчетНаОплатуПокупателю"); assert.equal(method, "POST");
    posted = JSON.parse(body || "") as Record<string, unknown>;
    return { body: JSON.stringify({ Ref_Key: posted.Ref_Key, Number: "000100" }) };
  });
  const client = new onec.OneCClient({ ...onec.DEFAULT_ONEC_MAPPING, descriptionField: "Описание", dueField: "СрокОплаты" });
  let readTemplate: Record<string, unknown> | null = null;
  const originalGet = client.get.bind(client);
  t.mock.method(client, "get", async (entity: string, documentId: string) => {
    const result = await originalGet(entity, documentId);
    if (documentId === templateId) readTemplate = result;
    return result;
  });
  assert.deepEqual(await client.createInvoice(target), { id, number: "000100" });
  assert.deepEqual(readTemplate, template, "The loaded accounting template and its service row must remain unchanged");
  assert.ok(posted);
  const sent = posted as Record<string, unknown>;
  assert.equal(sent.Ref_Key, id); assert.equal(sent.Организация_Key, process.env.ONEC_ORGANIZATION_ID);
  assert.equal(sent.Контрагент_Key, payerId); assert.equal(sent.ДоговорКонтрагента_Key, contractId); assert.equal(sent.ВалютаДокумента_Key, currencyId);
  assert.equal(sent.СуммаДокумента, 123.45); assert.equal(sent.Комментарий, `WBSURF:${target.id}\n${target.description}`);
  assert.equal(sent.Описание, target.description); assert.equal(sent.СрокОплаты, "2026-10-20T00:00:00");
  assert.equal(sent.Date, new Date(target.issuedAt.getTime() + 3 * 3600_000).toISOString().slice(0, 19));
  assert.deepEqual(sent.Товары, [{ LineNumber: 1, Номенклатура_Key: template.Товары[0].Номенклатура_Key, Содержание: "Услуга клуба",
    Количество: 1, Цена: 123.45, Сумма: 123.45, СуммаНДС: 0, СтавкаНДС: "БезНДС" }]);
  for (const field of ["DataVersion", "Posted", "DeletionMark", "Number", "odata.metadata", "Контрагент@navigationLinkUrl"]) assert.equal(sent[field], undefined);
  assert.equal(requests.filter(request => request.method === "POST").length, 1);
  assert.equal(onec.invoiceGuid(target.id), id);
  const noDue = await invoice(user.id, "123.45");
  const noDueId = onec.invoiceGuid(noDue.id); expectedIds.add(noDueId);
  assert.deepEqual(await client.createInvoice(noDue), { id: noDueId, number: "000100" });
  assert.equal((posted as Record<string, unknown>).СрокОплаты, "0001-01-01T00:00:00", "An unspecified due date must not be inherited from the template");
});

test("new accounting export refuses a template in foreign currency or belonging to another organization before posting", async t => {
  const user = await resident("7712345801"), target = await invoice(user.id);
  const id = onec.invoiceGuid(target.id), templateId = onec.invoiceGuid("unsafe-export-template"), currencyId = onec.invoiceGuid("unsafe-export-currency");
  const priorTemplate = process.env.ONEC_INVOICE_TEMPLATE_ID;
  process.env.ONEC_INVOICE_TEMPLATE_ID = templateId;
  t.after(() => { if (priorTemplate === undefined) delete process.env.ONEC_INVOICE_TEMPLATE_ID; else process.env.ONEC_INVOICE_TEMPLATE_ID = priorTemplate; });
  let wrongOrganization = false;
  const writes: string[] = [];
  interceptHttps(t, (url, method) => {
    if (method !== "GET") writes.push(method);
    const resource = decodeURIComponent(url.pathname.split("/odata/standard.odata/")[1]);
    if (resource === "$metadata") return { body: exportMetadataFixture };
    if (resource === `Document_СчетНаОплатуПокупателю(guid'${id}')`) return { status: 404, body: "{}" };
    if (resource === `Document_СчетНаОплатуПокупателю(guid'${templateId}')`) return { body: JSON.stringify({ Ref_Key: templateId, DeletionMark: false,
      Организация_Key: wrongOrganization ? onec.invoiceGuid("foreign-organization") : process.env.ONEC_ORGANIZATION_ID,
      ВалютаДокумента_Key: currencyId }) };
    assert.equal(resource, `Catalog_Валюты(guid'${currencyId}')`);
    return { body: JSON.stringify({ Ref_Key: currencyId, Code: "840" }) };
  });
  const client = new onec.OneCClient(onec.DEFAULT_ONEC_MAPPING);
  await assert.rejects(client.createInvoice(target), error => conflict(error) && /рублях/.test((error as FinanceError).message));
  wrongOrganization = true;
  await assert.rejects(client.createInvoice(target), error => error instanceof FinanceError && error.status === 503 && /организации/.test(error.message));
  assert.deepEqual(writes, []);
});

test("retrying accounting invoice export recognizes the stable GUID and never posts a duplicate", async t => {
  const user = await resident("7712345700"), target = await invoice(user.id);
  const id = onec.invoiceGuid(target.id), requests: string[] = [];
  interceptHttps(t, (url, method) => {
    requests.push(method);
    assert.ok(decodeURIComponent(url.pathname).includes(id));
    return { body: JSON.stringify({ Ref_Key: id, Number: "000042", Комментарий: `WBSURF:${target.id}\nЧленство`,
      Организация_Key: process.env.ONEC_ORGANIZATION_ID, СуммаДокумента: target.amountMinor / 100 }) };
  });
  const client = new onec.OneCClient(onec.DEFAULT_ONEC_MAPPING);
  assert.deepEqual(await client.createInvoice(target), { id, number: "000042" });
  assert.deepEqual(await client.createInvoice(target), { id, number: "000042" });
  assert.deepEqual(requests, ["GET", "GET"]);
  assert.equal(onec.extractOneCLocalId(`WBSURF:${target.id}\nDescription`), target.id);
  assert.equal(onec.extractOneCLocalId(`PREFIXWBSURF:${target.id}`), null);
});

test("accounting export rejects a stable GUID occupied by another local invoice", async t => {
  const user = await resident(), target = await invoice(user.id);
  interceptHttps(t, () => ({ body: JSON.stringify({ Ref_Key: onec.invoiceGuid(target.id), Number: "000043", Комментарий: "WBSURF:another-invoice" }) }));
  await assert.rejects(new onec.OneCClient(onec.DEFAULT_ONEC_MAPPING).createInvoice(target), conflict);
});

test("accounting export rejects retry documents with a conflicting organization or amount", async t => {
  const user = await resident(), target = await invoice(user.id);
  let wrongOrganization = true;
  interceptHttps(t, () => ({ body: JSON.stringify({ Ref_Key: onec.invoiceGuid(target.id), Number: "000044", Комментарий: `WBSURF:${target.id}`,
    Организация_Key: wrongOrganization ? onec.invoiceGuid("another-organization") : process.env.ONEC_ORGANIZATION_ID,
    СуммаДокумента: wrongOrganization ? target.amountMinor / 100 : (target.amountMinor + 1) / 100 }) }));
  const client = new onec.OneCClient(onec.DEFAULT_ONEC_MAPPING);
  await assert.rejects(client.createInvoice(target), conflict);
  wrongOrganization = false;
  await assert.rejects(client.createInvoice(target), conflict);
});

test("finance HTTP handlers reject missing cookies and read-only staff cannot mutate", async () => {
  // Use Next's actual request cookie store and JWT verification, without mocking sessions.
  Object.assign(globalThis, { AsyncLocalStorage });
  const { NextRequest } = await import("next/server");
  const { createRequestStoreForAPI } = await import("next/dist/server/async-storage/request-store.js");
  const { createWorkStore } = await import("next/dist/server/async-storage/work-store.js");
  const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external.js");
  const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external.js");
  const summary = await import("../src/app/api/finance/route");
  const invoices = await import("../src/app/api/finance/invoices/route");
  const { signToken } = await import("../src/lib/auth");
  const invoke = async (request: InstanceType<typeof NextRequest>, handler: () => Promise<Response>) => {
    const store = createRequestStoreForAPI(request, { pathname: request.nextUrl.pathname, search: request.nextUrl.search },
      { tags: [], expirationsByCacheKind: new Map() }, undefined, undefined);
    const work = createWorkStore({ page: `${request.nextUrl.pathname}/route`, buildId: "finance-test", deploymentId: "finance-test",
      previouslyRevalidatedTags: [], renderOpts: { supportsDynamicResponse: true, cacheComponents: false,
        waitUntil: undefined, onClose: () => {}, onAfterTaskError: undefined,
        experimental: { isRoutePPREnabled: false, authInterrupts: false } } });
    return workAsyncStorage.run(work, () => workUnitAsyncStorage.run(store, handler));
  };
  const request = new NextRequest("https://wbsurf.example.invalid/api/finance");
  assert.equal((await invoke(request, () => summary.GET(request))).status, 401);
  const creation = new NextRequest("https://wbsurf.example.invalid/api/finance/invoices", { method: "POST", body: "{}" });
  assert.equal((await invoke(creation, () => invoices.POST(creation))).status, 401);
  await prisma.admin.create({ data: { id: "staff", email: "staff@example.invalid", name: "Staff", role: "assistant", password: "test" } });
  await prisma.admin.create({ data: { id: "admin", email: "admin@example.invalid", name: "Admin", role: "super_admin", password: "test" } });
  const token = await signToken({ id: "staff", email: "staff@example.invalid", role: "assistant" });
  const forbidden = new NextRequest("https://wbsurf.example.invalid/api/finance/invoices", { method: "POST", body: "{}", headers: { Cookie: `admin_token=${token}` } });
  assert.equal((await invoke(forbidden, () => invoices.POST(forbidden))).status, 403);
  const tariffRoutes = await import("../src/app/api/tariffs/[id]/route");
  const tariff = await prisma.tariff.create({ data: { title: "Тариф неоплаченного счета", months: 1 } });
  const user = await resident();
  await invoice(user.id, "100.00", { tariffId: tariff.id, membershipMonths: 1, autoExtendMembership: true });
  const adminToken = await signToken({ id: "admin", email: "admin@example.invalid", role: "super_admin" });
  const removal = new NextRequest(`https://wbsurf.example.invalid/api/tariffs/${tariff.id}`, { method: "DELETE", headers: { Cookie: `admin_token=${adminToken}` } });
  assert.equal((await invoke(removal, () => tariffRoutes.DELETE(removal, { params: Promise.resolve({ id: tariff.id }) }))).status, 200);
  assert.equal((await prisma.tariff.findUniqueOrThrow({ where: { id: tariff.id } })).isActive, false, "A tariff needed by an unpaid invoice must be retained for membership extension");
});
