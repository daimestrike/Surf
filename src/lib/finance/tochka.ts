import { z } from "zod";
import { prisma } from "../prisma";
import { tochkaConfig } from "./config";
import { FinanceError, toMinor, transactionSchema, type IncomingTransaction } from "./domain";
import { remoteRequest, parseRemoteJson, RemoteError } from "./http";
import { decryptSecret, encryptSecret } from "./security";
import { withFinanceLease } from "./db";
import { bankTls, pause, signedMinor, RUBLE_CODES, type BankBalance } from "./bank-common";

const SCOPE = "accounts balances statements";
const PERMISSIONS = ["ReadAccountsBasic", "ReadBalances", "ReadStatements"];
const tokenSchema = z.object({ access_token: z.string().min(1), refresh_token: z.string().optional(), expires_in: z.number().int().positive() });
type Token = z.infer<typeof tokenSchema>;

const oauthMode = () => !!tochkaConfig().clientId;
const accountId = () => { const cfg = tochkaConfig(); return `${cfg.accountNumber}/${cfg.bic}`; };

async function tokenRequest(form: Record<string, string>): Promise<Token> {
  const cfg = tochkaConfig();
  const raw = await remoteRequest(new URL("token", cfg.oauth), { method: "POST", tls: await bankTls(cfg.caPath, "Точки"),
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ ...form, client_id: cfg.clientId, client_secret: cfg.clientSecret }).toString() });
  const parsed = tokenSchema.safeParse(parseRemoteJson(raw));
  if (!parsed.success) throw new FinanceError("Точка вернула некорректный токен доступа", 502);
  return parsed.data;
}

/**
 * Согласие (consent) создается токеном приложения и подтверждается владельцем
 * счета на странице Точки. Без него OAuth-токен не видит выписку.
 */
export async function tochkaAuthorizeUrl(state: string): Promise<string> {
  const cfg = tochkaConfig();
  if (!cfg.clientId) throw new FinanceError("OAuth Точки не настроен: задайте TOCHKA_CLIENT_ID", 503);
  const app = await tokenRequest({ grant_type: "client_credentials", scope: SCOPE });
  const raw = await remoteRequest(new URL("consent/v1.0/consents", cfg.api), { method: "POST", tls: await bankTls(cfg.caPath, "Точки"),
    headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${app.access_token}` },
    body: JSON.stringify({ Data: { permissions: PERMISSIONS } }) });
  const consent = z.object({ Data: z.object({ consentId: z.string().min(1) }) }).safeParse(parseRemoteJson(raw));
  if (!consent.success) throw new FinanceError("Точка не создала согласие на доступ к счету", 502);
  const url = new URL("authorize", cfg.oauth);
  url.search = new URLSearchParams({ client_id: cfg.clientId, response_type: "code", state, redirect_uri: cfg.redirectUri,
    scope: SCOPE, consent_id: consent.data.Data.consentId }).toString();
  return url.toString();
}

async function saveToken(token: Token, previousRefresh?: string) {
  await prisma.financeConnection.upsert({ where: { id: "tochka" }, create: { id: "tochka" }, update: {} });
  await prisma.financeConnection.update({ where: { id: "tochka" }, data: {
    tokenCipher: encryptSecret({ ...token, refresh_token: token.refresh_token || previousRefresh }),
    tokenExpiresAt: new Date(Date.now() + token.expires_in * 1000), lastError: null,
  } });
}

export async function exchangeTochkaCode(code: string) {
  return withFinanceLease("finance:tochka-token", async () => {
    await saveToken(await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: tochkaConfig().redirectUri, scope: SCOPE }));
  });
}

async function accessToken(force = false): Promise<string> {
  if (!oauthMode()) {
    // Без OAuth: личный JWT-ключ (остатки) или общий токен песочницы.
    const jwt = process.env.TOCHKA_JWT?.trim();
    if (jwt) return jwt;
    if (tochkaConfig().sandbox) return "working_token";
    throw new FinanceError("Задайте TOCHKA_JWT или подключите OAuth-приложение Точки", 503);
  }
  return withFinanceLease("finance:tochka-token", async () => {
    const conn = await prisma.financeConnection.findUnique({ where: { id: "tochka" } });
    if (!conn?.tokenCipher) throw new FinanceError("Подключите Точку: кнопка «Войти через Точку»", 503);
    const old = decryptSecret<Token>(conn.tokenCipher);
    if (!force && conn.tokenExpiresAt && conn.tokenExpiresAt.getTime() > Date.now() + 60_000) return old.access_token;
    if (!old.refresh_token) throw new FinanceError("Срок доступа к Точке истек. Повторите вход через Точку", 503);
    const token = await tokenRequest({ grant_type: "refresh_token", refresh_token: old.refresh_token, scope: SCOPE });
    await saveToken(token, old.refresh_token);
    return token.access_token;
  });
}

// OAuth-запросы требуют CustomerCode владельца счета: берем его из списка счетов один раз на процесс.
let customerCode: { account: string; code: string } | null = null;

async function api(method: "GET" | "POST", path: string, body?: unknown, retried = false): Promise<unknown> {
  const cfg = tochkaConfig();
  const headers: Record<string, string> = { Accept: "application/json", Authorization: `Bearer ${await accessToken(retried)}` };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (oauthMode() && path !== "open-banking/v1.0/accounts") headers.CustomerCode = await ownerCode();
  try {
    return parseRemoteJson(await remoteRequest(new URL(path, cfg.api), { method, headers, tls: await bankTls(cfg.caPath, "Точки"),
      body: body === undefined ? undefined : JSON.stringify(body) }));
  } catch (e) {
    if (e instanceof RemoteError && e.remoteStatus === 401 && oauthMode() && !retried) return api(method, path, body, true);
    if (e instanceof RemoteError && e.remoteStatus === 501) throw new FinanceError("Точка не отдает выписку по JWT-ключу: подключите счет через OAuth (TOCHKA_CLIENT_ID)", 503);
    if (e instanceof RemoteError && e.remoteStatus === 403) throw new FinanceError("Точка отказала в доступе: проверьте разрешения ключа или согласия (счета, остатки, выписки)", 503);
    throw e;
  }
}

async function ownerCode(): Promise<string> {
  const id = accountId();
  if (customerCode?.account === id) return customerCode.code;
  const raw = await api("GET", "open-banking/v1.0/accounts");
  const list = z.object({ Data: z.object({ Account: z.array(z.object({ accountId: z.string(), customerCode: z.string() })) }) }).safeParse(raw);
  if (!list.success) throw new FinanceError("Некорректный список счетов Точки", 502);
  const account = list.data.Data.Account.find(a => a.accountId === id);
  if (!account) throw new FinanceError("Счет TOCHKA_ACCOUNT_NUMBER не найден среди счетов, к которым выдан доступ", 503);
  customerCode = { account: id, code: account.customerCode };
  return account.customerCode;
}

const party = z.object({ inn: z.union([z.string(), z.number()]).nullish(), name: z.string().nullish() }).nullish();
const tochkaRow = z.object({
  transactionId: z.string().nullish(), paymentId: z.string().nullish(),
  creditDebitIndicator: z.enum(["Credit", "Debit"]), status: z.string().nullish(),
  documentProcessDate: z.string().nullish(), description: z.string().nullish(),
  Amount: z.object({ amount: z.union([z.number(), z.string()]), currency: z.string() }),
  DebtorParty: party,
});

export function normalizeTochkaTransaction(raw: unknown, accountNumber: string, day: string): IncomingTransaction | null {
  const parsed = tochkaRow.safeParse(raw);
  if (!parsed.success) throw new FinanceError("Формат операции Точки не соответствует спецификации", 502);
  const row = parsed.data;
  if (row.creditDebitIndicator === "Debit") return null;
  // Pending — предварительная проводка; она придет снова как Booked при перечитывании последних дней.
  if (row.status && row.status !== "Booked") return null;
  if (!RUBLE_CODES.includes(row.Amount.currency.toUpperCase())) return null;
  const minor = toMinor(row.Amount.amount);
  if (minor === 0) return null;
  const externalId = row.transactionId || row.paymentId;
  if (!externalId) throw new FinanceError("Точка не указала идентификатор операции", 502);
  return transactionSchema.parse({ externalId, accountNumber, amountMinor: minor, bookedAt: row.documentProcessDate || day,
    payerName: row.DebtorParty?.name || "", payerInn: row.DebtorParty?.inn ? String(row.DebtorParty.inn).padStart(10, "0") : null,
    purpose: row.description || "" });
}

const statementSchema = z.object({ statementId: z.string().nullish(), status: z.string(), Transaction: z.array(z.unknown()).nullish() });
function firstStatement(raw: unknown) {
  const parsed = z.object({ Data: z.object({ Statement: z.union([statementSchema, z.array(statementSchema).min(1)]) }) }).safeParse(raw);
  if (!parsed.success) throw new FinanceError("Некорректный формат выписки Точки", 502);
  const s = parsed.data.Data.Statement;
  return Array.isArray(s) ? s[0] : s;
}

/** Выписка Точки асинхронная: заказываем день и ждем готовности, продлевая блокировку обмена. */
export async function fetchTochkaDay(date: string, renew: () => Promise<void>, wait = pause): Promise<IncomingTransaction[]> {
  const cfg = tochkaConfig(), id = accountId();
  await renew();
  const created = firstStatement(await api("POST", "open-banking/v1.0/statements",
    { Data: { Statement: { accountId: id, startDateTime: date, endDateTime: date } } }));
  if (!created.statementId) throw new FinanceError("Точка не вернула номер выписки", 502);
  // В пути счет передается вместе с БИК; слеш кодируется, иначе Точка отвечает 404.
  const path = `open-banking/v1.0/accounts/${encodeURIComponent(id)}/statements/${encodeURIComponent(created.statementId)}`;
  for (let attempt = 0; attempt < 40; attempt++) {
    await renew();
    const statement = firstStatement(await api("GET", path));
    if (statement.status === "Ready") {
      const incoming: IncomingTransaction[] = [];
      for (const row of statement.Transaction ?? []) {
        const normalized = normalizeTochkaTransaction(row, cfg.accountNumber, date);
        if (normalized) incoming.push(normalized);
      }
      return incoming;
    }
    if (statement.status === "Error") throw new FinanceError("Точка не смогла сформировать выписку", 502);
    await wait(Math.min(500 * (attempt + 1), 3000));
  }
  throw new FinanceError("Точка не подготовила выписку за отведенное время. Повторите обмен позже.", 504);
}

const BALANCE_PRIORITY = ["ClosingAvailable", "InterimAvailable", "Expected", "OpeningAvailable"];

export async function fetchTochkaBalance(): Promise<BankBalance> {
  const cfg = tochkaConfig();
  const raw = await api("GET", `open-banking/v1.0/accounts/${encodeURIComponent(accountId())}/balances`);
  const parsed = z.object({ Data: z.object({ Balance: z.array(z.object({ type: z.string(), creditDebitIndicator: z.string().nullish(),
    Amount: z.object({ amount: z.union([z.number(), z.string()]), currency: z.string() }) })) }) }).safeParse(raw);
  if (!parsed.success || !parsed.data.Data.Balance.length) throw new FinanceError("Точка вернула некорректный остаток", 502);
  const rows = parsed.data.Data.Balance;
  const row = BALANCE_PRIORITY.map(type => rows.find(b => b.type === type)).find(Boolean) ?? rows[0];
  if (!RUBLE_CODES.includes(row.Amount.currency.toUpperCase())) throw new FinanceError("Счет Точки не рублевый: сверка поддерживает только рубли", 503);
  const minor = signedMinor(row.Amount.amount);
  return { accountNumber: cfg.accountNumber, balanceMinor: row.creditDebitIndicator === "Debit" ? -minor : minor, currency: "RUB" };
}
