import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import https from "node:https";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import type { ClientRequest, IncomingMessage, OutgoingHttpHeaders } from "node:http";
import type { PrismaClient } from "@prisma/client";
import { FinanceError } from "../src/lib/finance/domain";

// Точка и Т-Банк проверяются на перехваченном HTTPS: ни один запрос не уходит
// в банк, база — временный файл, а не рабочая.
let temporaryDirectory = "";
let prisma: PrismaClient;
let tochka: typeof import("../src/lib/finance/tochka");
let tbank: typeof import("../src/lib/finance/tbank");
let sync: typeof import("../src/lib/finance/sync");
const tochkaAccount = "40702810000000000002", tbankAccount = "40702810000000000003";
const originalEnvironment = { ...process.env };
const externalFetch = globalThis.fetch;
const externalHttpsRequest = https.request;
const noWait = async () => {};

test.before(async () => {
  const temporaryRoot = await realpath(tmpdir());
  temporaryDirectory = await mkdtemp(path.join(temporaryRoot, "wbsurf-banks-test-"));
  const databasePath = path.join(temporaryDirectory, "banks.db");
  assert.ok(!databasePath.startsWith(path.resolve("prisma")), "The real database must never be used");
  await writeFile(databasePath, "", { flag: "wx" });
  for (const key of Object.keys(process.env)) if (/^(ALFA|TOCHKA|TBANK|ONEC)_/.test(key)) delete process.env[key];
  process.env.DATABASE_URL = `file:${databasePath}`;
  process.env.FINANCE_ENCRYPTION_KEY = "b2".repeat(32);
  process.env.TOCHKA_ACCOUNT_NUMBER = tochkaAccount;
  process.env.TBANK_ACCOUNT_NUMBER = tbankAccount;
  await promisify(execFile)(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--schema", path.resolve("prisma/schema.prisma")], {
    cwd: path.resolve("."), env: { ...process.env }, timeout: 60_000, maxBuffer: 1_000_000,
  });
  ({ prisma } = await import("../src/lib/prisma"));
  tochka = await import("../src/lib/finance/tochka");
  tbank = await import("../src/lib/finance/tbank");
  sync = await import("../src/lib/finance/sync");
  globalThis.fetch = async () => { throw new Error("Unexpected external fetch in bank tests"); };
  https.request = (() => { throw new Error("Unexpected external HTTPS request in bank tests"); }) as typeof https.request;
});

test.after(async () => {
  globalThis.fetch = externalFetch;
  https.request = externalHttpsRequest;
  if (prisma) await prisma.$disconnect();
  if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true });
  for (const key of Object.keys(process.env)) if (!(key in originalEnvironment)) delete process.env[key];
  Object.assign(process.env, originalEnvironment);
});

type Reply = { status?: number; body: string };
function interceptHttps(t: TestContext, respond: (url: URL, method: string, body: string | undefined, headers: OutgoingHttpHeaders) => Reply) {
  t.mock.method(https, "request", ((url: URL, options: { method?: string; headers?: OutgoingHttpHeaders }, callback: (response: IncomingMessage) => void) => {
    const request = new EventEmitter() as ClientRequest;
    request.destroy = (() => { request.emit("close"); return request; }) as typeof request.destroy;
    request.end = ((body?: string) => {
      queueMicrotask(() => {
        try {
          const reply = respond(new URL(url), options.method || "GET", body, options.headers ?? {});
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

const tbankCredit = (operationId: string, amount: number | string, extra: Record<string, unknown> = {}) => ({
  operationId, operationDate: "2026-10-01T09:15:00Z", typeOfOperation: "Credit", operationStatus: "Transaction",
  accountAmount: amount, payPurpose: `Оплата по счету ${operationId}`, counterParty: { name: "ООО Плательщик", inn: "7712345678" }, ...extra,
});

test("T-Bank credits become receipts while debits and authorizations are skipped", () => {
  const row = tbank.normalizeTbankOperation(tbankCredit("tb-1", 1500.5), tbankAccount);
  assert.deepEqual(row, { externalId: "tb-1", accountNumber: tbankAccount, amountMinor: 150050, bookedAt: "2026-10-01T09:15:00Z",
    payerName: "ООО Плательщик", payerInn: "7712345678", purpose: "Оплата по счету tb-1" });
  assert.equal(tbank.normalizeTbankOperation(tbankCredit("tb-2", 10, { typeOfOperation: "Debit" }), tbankAccount), null);
  assert.equal(tbank.normalizeTbankOperation(tbankCredit("tb-3", 10, { operationStatus: "Authorization" }), tbankAccount), null);
  // Без counterParty плательщик берется из payer
  assert.equal(tbank.normalizeTbankOperation(tbankCredit("tb-4", "99.90", { counterParty: null, payer: { name: "ИП Тест", inn: 123456789012 } }), tbankAccount)?.payerInn, "123456789012");
  assert.throws(() => tbank.normalizeTbankOperation(tbankCredit("tb-5", 10, { typeOfOperation: "Unknown" }), tbankAccount), FinanceError);
  assert.throws(() => tbank.normalizeTbankOperation({ operationId: "tb-6" }, tbankAccount), FinanceError);
});

test("T-Bank statement reads one Moscow day through every cursor page with the token", async t => {
  const cursors: Array<string | null> = [];
  interceptHttps(t, (url, method, _body, headers) => {
    assert.equal(method, "GET");
    assert.equal(url.origin + url.pathname, "https://business.tbank.ru/openapi/sandbox/api/v1/statement");
    assert.equal(headers.Authorization, "Bearer TBankSandboxToken");
    assert.equal(url.searchParams.get("accountNumber"), tbankAccount);
    assert.equal(url.searchParams.get("from"), "2026-09-30T21:00:00.000Z");
    assert.equal(url.searchParams.get("to"), "2026-10-01T20:59:59.999Z");
    const cursor = url.searchParams.get("cursor"); cursors.push(cursor);
    return { body: JSON.stringify(cursor
      ? { operations: [tbankCredit("tb-page-2", 20)] }
      : { operations: [tbankCredit("tb-page-1", 10), tbankCredit("tb-out", 5, { typeOfOperation: "Debit" })], nextCursor: "next-1" }) };
  });
  const rows = await tbank.fetchTbankDay("2026-10-01", noWait);
  assert.deepEqual(cursors, [null, "next-1"]);
  assert.deepEqual(rows.map(r => r.externalId), ["tb-page-1", "tb-page-2"]);
});

test("T-Bank repeating a cursor fails instead of looping", async t => {
  interceptHttps(t, () => ({ body: JSON.stringify({ operations: [tbankCredit("tb-loop", 10)], nextCursor: "same" }) }));
  await assert.rejects(tbank.fetchTbankDay("2026-10-01", noWait), FinanceError);
});

test("T-Bank rejected token explains what to check", async t => {
  interceptHttps(t, () => ({ status: 401, body: "{}" }));
  await assert.rejects(tbank.fetchTbankDay("2026-10-01", noWait), /TBANK_TOKEN/);
});

test("an untrusted bank certificate points to the CA chain setting", async t => {
  interceptHttps(t, () => { throw Object.assign(new Error("self-signed certificate in certificate chain"), { code: "SELF_SIGNED_CERT_IN_CHAIN" }); });
  await assert.rejects(tbank.fetchTbankDay("2026-10-01", noWait), /TBANK_TLS_CA_PATH/);
});

test("T-Bank balance picks the configured ruble account and keeps balances above the invoice limit", async t => {
  interceptHttps(t, url => {
    assert.equal(url.pathname, "/openapi/sandbox/api/v4/bank-accounts");
    return { body: JSON.stringify([
      { accountNumber: "40702810000000000099", currency: "643", balance: { otb: "1.00" } },
      { accountNumber: tbankAccount, currency: "643", balance: { otb: "125000000.55" } },
    ]) };
  });
  const balance = await tbank.fetchTbankBalance();
  assert.equal(balance.balanceMinor, BigInt("12500000055"));
});

const tochkaCredit = (transactionId: string, amount: number, extra: Record<string, unknown> = {}) => ({
  transactionId, paymentId: `p-${transactionId}`, creditDebitIndicator: "Credit", status: "Booked", documentProcessDate: "2026-10-01",
  description: "Оплата членства", Amount: { amount, amountNat: amount, currency: "RUB" }, DebtorParty: { inn: "7707083893", name: "ООО Покупатель" }, ...extra,
});

test("Tochka statement is ordered, polled until ready and the account id slash is encoded", async t => {
  const calls: string[] = [];
  let polls = 0;
  interceptHttps(t, (url, method, body, headers) => {
    assert.equal(url.origin, "https://enter.tochka.com");
    assert.equal(headers.Authorization, "Bearer working_token");
    calls.push(`${method} ${url.pathname}`);
    if (method === "POST") {
      assert.deepEqual(JSON.parse(body!), { Data: { Statement: { accountId: `${tochkaAccount}/044525104`, startDateTime: "2026-10-01", endDateTime: "2026-10-01" } } });
      return { body: JSON.stringify({ Data: { Statement: { statementId: "st-1", status: "Created", accountId: `${tochkaAccount}/044525104` } } }) };
    }
    polls++;
    return { body: JSON.stringify({ Data: { Statement: [polls === 1 ? { statementId: "st-1", status: "Processing" } : { statementId: "st-1", status: "Ready", Transaction: [
      tochkaCredit("tc-1", 195.6),
      tochkaCredit("tc-pending", 50, { status: "Pending" }),
      tochkaCredit("tc-out", 70, { creditDebitIndicator: "Debit" }),
      tochkaCredit("tc-usd", 10, { Amount: { amount: 10, currency: "USD" } }),
    ] }] } }) };
  });
  const rows = await tochka.fetchTochkaDay("2026-10-01", noWait, noWait);
  assert.deepEqual(calls, [
    "POST /sandbox/v2/open-banking/v1.0/statements",
    `GET /sandbox/v2/open-banking/v1.0/accounts/${tochkaAccount}%2F044525104/statements/st-1`,
    `GET /sandbox/v2/open-banking/v1.0/accounts/${tochkaAccount}%2F044525104/statements/st-1`,
  ]);
  assert.deepEqual(rows, [{ externalId: "tc-1", accountNumber: tochkaAccount, amountMinor: 19560, bookedAt: "2026-10-01",
    payerName: "ООО Покупатель", payerInn: "7707083893", purpose: "Оплата членства" }]);
});

test("Tochka statement error and missing operation ids are reported", async t => {
  interceptHttps(t, (_url, method) => ({ body: JSON.stringify({ Data: { Statement: method === "POST" ? { statementId: "st-2", status: "Created" } : [{ statementId: "st-2", status: "Error" }] } }) }));
  await assert.rejects(tochka.fetchTochkaDay("2026-10-01", noWait, noWait), /не смогла сформировать/);
  assert.throws(() => tochka.normalizeTochkaTransaction(tochkaCredit("", 10, { transactionId: null, paymentId: null }), tochkaAccount, "2026-10-01"), FinanceError);
});

test("Tochka JWT without OAuth explains that the statement needs OAuth", async t => {
  process.env.TOCHKA_JWT = "synthetic-jwt";
  t.after(() => { delete process.env.TOCHKA_JWT; });
  interceptHttps(t, (_url, _method, _body, headers) => { assert.equal(headers.Authorization, "Bearer synthetic-jwt"); return { status: 501, body: "{}" }; });
  await assert.rejects(tochka.fetchTochkaDay("2026-10-01", noWait, noWait), /OAuth/);
});

test("Tochka balance prefers the closing available amount and keeps the debit sign", async t => {
  interceptHttps(t, url => {
    assert.equal(url.pathname, `/sandbox/v2/open-banking/v1.0/accounts/${tochkaAccount}%2F044525104/balances`);
    return { body: JSON.stringify({ Data: { Balance: [
      { type: "OpeningAvailable", creditDebitIndicator: "Credit", Amount: { amount: 10, currency: "RUB" } },
      { type: "ClosingAvailable", creditDebitIndicator: "Debit", Amount: { amount: "1234.5", currency: "RUB" } },
    ] } }) };
  });
  assert.equal((await tochka.fetchTochkaBalance()).balanceMinor, BigInt(-123450));
});

test("enabled T-Bank sync imports receipts, advances its own cursor and stores the balance", async t => {
  await prisma.financeConnection.upsert({ where: { id: "tbank" }, create: { id: "tbank", enabled: true }, update: { enabled: true } });
  interceptHttps(t, url => url.pathname.endsWith("/bank-accounts")
    ? { body: JSON.stringify([{ accountNumber: tbankAccount, currency: "643", balance: { otb: 4200 } }]) }
    : { body: JSON.stringify({ operations: [tbankCredit(`sync-${url.searchParams.get("from")}`, 100)] }) });
  const [result] = await sync.syncFinance({ provider: "tbank", from: "2026-10-01", until: "2026-10-02" });
  assert.equal(result.status, "success", result.error);
  assert.equal(result.processed, 2);
  assert.equal(await prisma.bankTransaction.count({ where: { accountNumber: tbankAccount } }), 2);
  assert.equal((await prisma.financeConnection.findUniqueOrThrow({ where: { id: "tbank" } })).cursor, "2026-10-02");
  assert.equal((await prisma.financeConnection.findUniqueOrThrow({ where: { id: "alfa" } })).cursor, null);
  assert.equal((await prisma.bankBalance.findUniqueOrThrow({ where: { provider: "tbank" } })).balanceMinor, BigInt(420000));
  // Повторная загрузка тех же дней не создает дублей
  await sync.syncFinance({ provider: "tbank", from: "2026-10-01", until: "2026-10-02" });
  assert.equal(await prisma.bankTransaction.count({ where: { accountNumber: tbankAccount } }), 2);
});

test("a failing balance does not discard an imported statement", async t => {
  interceptHttps(t, url => url.pathname.endsWith("/bank-accounts")
    ? { status: 500, body: "{}" }
    : { body: JSON.stringify({ operations: [tbankCredit("balance-fails", 100)] }) });
  const [result] = await sync.syncFinance({ provider: "tbank", from: "2026-10-03", until: "2026-10-03" });
  assert.equal(result.status, "success");
  assert.ok(result.balanceError);
  assert.equal(await prisma.bankTransaction.count({ where: { externalId: "balance-fails" } }), 1);
});

test("Tochka in production refuses to sync before the owner signs in through the bank", async () => {
  Object.assign(process.env, { TOCHKA_ENVIRONMENT: "production", TOCHKA_CLIENT_ID: "client", TOCHKA_CLIENT_SECRET: "secret",
    TOCHKA_REDIRECT_URI: "https://crm.example.invalid/api/finance/tochka/callback" });
  try {
    await prisma.financeConnection.upsert({ where: { id: "tochka" }, create: { id: "tochka", enabled: true }, update: { enabled: true } });
    const [result] = await sync.syncFinance({ provider: "tochka", from: "2026-10-01", until: "2026-10-01" });
    assert.equal(result.status, "error");
    assert.match(result.error!, /вход через банк/);
    const connections = await sync.financeConnections();
    assert.deepEqual(connections.map(c => c.id), ["onec", "alfa", "tochka", "tbank"]);
    assert.equal(connections.find(c => c.id === "tochka")?.authorized, false);
  } finally {
    for (const key of ["TOCHKA_ENVIRONMENT", "TOCHKA_CLIENT_ID", "TOCHKA_CLIENT_SECRET", "TOCHKA_REDIRECT_URI"]) delete process.env[key];
  }
});
