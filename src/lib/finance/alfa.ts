import { readFile } from "node:fs/promises";
import { createPublicKey } from "node:crypto";
import { rootCertificates } from "node:tls";
import { compactVerify } from "jose";
import { z } from "zod";
import { prisma } from "../prisma";
import { alfaConfig } from "./config";
import { decryptSecret, encryptSecret } from "./security";
import { FinanceError, toMinor, transactionSchema, type IncomingTransaction } from "./domain";
import { remoteRequest, parseRemoteJson, RemoteError } from "./http";
import { withFinanceLease } from "./db";

const tokenSchema = z.object({ access_token: z.string().min(1), refresh_token: z.string().optional(), expires_in: z.number().int().positive() });
type Token = z.infer<typeof tokenSchema>;

async function tls() {
  const config = alfaConfig();
  try { return { cert: await readFile(config.certPath), key: await readFile(config.keyPath), passphrase: config.passphrase,
    ...(config.caPath ? { ca: [...rootCertificates, await readFile(config.caPath, "utf8")] } : {}) }; }
  catch { throw new FinanceError("Не удалось прочитать TLS-сертификат или ключ Альфа-Банка", 503); }
}

async function decodeResponse(raw: string): Promise<unknown> {
  if (/^[\w-]+\.[\w-]+\.[\w-]+$/.test(raw.trim())) {
    const path = process.env.ALFA_RESPONSE_CERT_PATH;
    if (!path) throw new FinanceError("Для проверки подписи ответа банка укажите ALFA_RESPONSE_CERT_PATH", 503);
    try {
      const result = await compactVerify(raw.trim(), createPublicKey(await readFile(path)), { algorithms: ["RS256"] });
      return parseRemoteJson(new TextDecoder().decode(result.payload));
    } catch { throw new FinanceError("Не удалось проверить подпись ответа Альфа-Банка", 502); }
  }
  return parseRemoteJson(raw);
}

async function tokenRequest(form: Record<string, string>): Promise<Token> {
  const cfg = alfaConfig();
  const body = new URLSearchParams({ ...form, client_id: cfg.clientId, client_secret: cfg.clientSecret }).toString();
  const raw = await remoteRequest(new URL(cfg.token), {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body, tls: await tls(),
  });
  const parsed = tokenSchema.safeParse(await decodeResponse(raw));
  if (!parsed.success) throw new FinanceError("Банк вернул некорректный токен доступа", 502);
  return parsed.data;
}

async function saveToken(token: Token, previousRefresh?: string) {
  await prisma.financeConnection.upsert({ where: { id: "alfa" }, create: { id: "alfa" }, update: {} });
  await prisma.financeConnection.update({ where: { id: "alfa" }, data: {
    tokenCipher: encryptSecret({ ...token, refresh_token: token.refresh_token || previousRefresh }),
    tokenExpiresAt: new Date(Date.now() + token.expires_in * 1000), lastError: null,
  } });
}

export async function exchangeAlfaCode(code: string, verifier: string) {
  return withFinanceLease("finance:alfa-token", async () => {
    const token = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: alfaConfig().redirectUri, code_verifier: verifier });
    await saveToken(token);
  });
}

async function accessToken(force = false): Promise<string> {
  return withFinanceLease("finance:alfa-token", async () => {
    const conn = await prisma.financeConnection.findUnique({ where: { id: "alfa" } });
    if (!conn?.tokenCipher) throw new FinanceError("Подключите Альфа-Банк через Alfa ID", 503);
    const old = decryptSecret<Token>(conn.tokenCipher);
    if (!force && conn.tokenExpiresAt && conn.tokenExpiresAt.getTime() > Date.now() + 60_000) return old.access_token;
    if (!old.refresh_token) throw new FinanceError("Срок токена истек. Повторите подключение через Alfa ID", 503);
    const token = await tokenRequest({ grant_type: "refresh_token", refresh_token: old.refresh_token });
    await saveToken(token, old.refresh_token);
    return token.access_token;
  });
}

const alfaRow = z.object({
  transactionId: z.string().min(1), direction: z.string(), operationDate: z.string(), paymentPurpose: z.string().nullish(),
  amount: z.object({ amount: z.union([z.number(), z.string()]), currencyName: z.string() }),
  rurTransfer: z.object({ payerName: z.string().nullish(), payerInn: z.union([z.string(), z.number()]).nullish() }).nullish(),
});

export function normalizeAlfaTransaction(raw: unknown, accountNumber: string): IncomingTransaction | null {
  const direction = z.object({ direction: z.enum(["CREDIT", "DEBIT"]) }).safeParse(raw);
  if (!direction.success) throw new FinanceError("Банк вернул неизвестное направление операции", 502);
  if (direction.data.direction === "DEBIT") return null;
  const currency = z.object({ amount: z.object({ currencyName: z.string() }) }).safeParse(raw);
  if (!currency.success) throw new FinanceError("Банк не указал валюту входящей операции", 502);
  if (!["RUB", "RUR"].includes(currency.data.amount.currencyName)) return null;
  const parsed = alfaRow.safeParse(raw);
  if (!parsed.success) throw new FinanceError("Формат операции Альфа-Банка не соответствует спецификации", 502);
  const row = parsed.data;
  const minor = toMinor(row.amount.amount);
  if (minor === 0) return null;
  return transactionSchema.parse({ externalId: row.transactionId, accountNumber, amountMinor: minor,
    bookedAt: row.operationDate, payerName: row.rurTransfer?.payerName || "",
    payerInn: row.rurTransfer?.payerInn ? String(row.rurTransfer.payerInn).padStart(10, "0") : null,
    purpose: row.paymentPurpose || "" });
}

/** One bank day, all pages; no cursor advances until the entire day is saved. */
export async function fetchAlfaDay(date: string, renew: () => Promise<void>): Promise<IncomingTransaction[]> {
  const cfg = alfaConfig();
  const incoming: IncomingTransaction[] = [], pages = new Set<number>();
  let page = 1;
  for (;;) {
    await renew();
    if (pages.has(page) || pages.size >= 100) throw new FinanceError("Некорректная пагинация выписки Альфа-Банка", 502);
    pages.add(page);
    const url = new URL("statement/transactions", cfg.api);
    url.search = new URLSearchParams({ accountNumber: cfg.accountNumber, statementDate: date, page: String(page) }).toString();
    let raw: string;
    try { raw = await remoteRequest(url, { tls: await tls(), headers: { Accept: "application/json", Authorization: `Bearer ${await accessToken()}` } }); }
    catch (e) {
      if (!(e instanceof RemoteError) || e.remoteStatus !== 401) throw e;
      raw = await remoteRequest(url, { tls: await tls(), headers: { Accept: "application/json", Authorization: `Bearer ${await accessToken(true)}` } });
    }
    const parsed = z.object({ transactions: z.array(z.unknown()), _links: z.array(z.object({ rel: z.string(), href: z.string() })).default([]) }).safeParse(await decodeResponse(raw));
    if (!parsed.success) throw new FinanceError("Некорректный формат выписки Альфа-Банка", 502);
    for (const row of parsed.data.transactions) {
      const normalized = normalizeAlfaTransaction(row, cfg.accountNumber);
      if (normalized) incoming.push(normalized);
    }
    const next = parsed.data._links.find(link => link.rel === "next");
    if (!next) {
      // A full page without an explicit next link still requires checking the next page.
      if (parsed.data.transactions.length < 1000) break;
      page++; continue;
    }
    // Follow only the page value; never send credentials to a supplied href.
    const query = next.href.includes("?") ? next.href.split("?")[1] : next.href;
    const nextPage = Number(new URLSearchParams(query).get("page"));
    if (!Number.isInteger(nextPage) || nextPage <= page) throw new FinanceError("Некорректная следующая страница банка", 502);
    page = nextPage;
  }
  return incoming;
}
