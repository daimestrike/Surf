import { z } from "zod";
import { tbankConfig } from "./config";
import { FinanceError, toMinor, transactionSchema, type IncomingTransaction } from "./domain";
import { remoteRequest, parseRemoteJson, RemoteError } from "./http";
import { bankTls, signedMinor, RUBLE_CODES, type BankBalance } from "./bank-common";

async function tbankGet(path: string, query: Record<string, string>): Promise<unknown> {
  const cfg = tbankConfig();
  const url = new URL(path, cfg.api);
  url.search = new URLSearchParams(query).toString();
  try {
    return parseRemoteJson(await remoteRequest(url, { tls: await bankTls(cfg.caPath, "Т-Банка"),
      headers: { Accept: "application/json", Authorization: `Bearer ${cfg.token}` } }));
  } catch (e) {
    if (e instanceof RemoteError && [401, 403].includes(e.remoteStatus)) throw new FinanceError("Т-Банк отклонил токен T-API: проверьте TBANK_TOKEN и разрешения на счета и выписку", 503);
    throw e;
  }
}

const counterparty = z.object({ name: z.string().nullish(), inn: z.union([z.string(), z.number()]).nullish() }).nullish();
const tbankRow = z.object({
  operationId: z.string().min(1), operationDate: z.string(), typeOfOperation: z.string(),
  operationStatus: z.string().nullish(),
  accountAmount: z.union([z.number(), z.string()]).nullish(), operationAmount: z.union([z.number(), z.string()]).nullish(),
  payPurpose: z.string().nullish(), description: z.string().nullish(),
  counterParty: counterparty, payer: counterparty,
});

export function normalizeTbankOperation(raw: unknown, accountNumber: string): IncomingTransaction | null {
  const parsed = tbankRow.safeParse(raw);
  if (!parsed.success) throw new FinanceError("Формат операции Т-Банка не соответствует спецификации", 502);
  const row = parsed.data, direction = row.typeOfOperation.toLowerCase();
  if (direction === "debit") return null;
  if (direction !== "credit") throw new FinanceError("Т-Банк вернул неизвестное направление операции", 502);
  // Авторизации еще могут отмениться — в сверку попадают только проведенные операции.
  if (row.operationStatus && row.operationStatus.toLowerCase() !== "transaction") return null;
  const amount = row.accountAmount ?? row.operationAmount;
  if (amount === null || amount === undefined) throw new FinanceError("Т-Банк не указал сумму операции", 502);
  const minor = toMinor(amount);
  if (minor === 0) return null;
  const party = row.counterParty ?? row.payer;
  return transactionSchema.parse({ externalId: row.operationId, accountNumber, amountMinor: minor,
    bookedAt: row.operationDate, payerName: party?.name || "",
    payerInn: party?.inn ? String(party.inn).padStart(10, "0") : null,
    purpose: row.payPurpose || row.description || "" });
}

/** Один банковский день по Москве, все страницы курсора */
export async function fetchTbankDay(date: string, renew: () => Promise<void>): Promise<IncomingTransaction[]> {
  const cfg = tbankConfig();
  const from = new Date(`${date}T00:00:00+03:00`), to = new Date(from.getTime() + 86400_000 - 1);
  const incoming: IncomingTransaction[] = [], cursors = new Set<string>();
  let cursor: string | null = null;
  for (;;) {
    await renew();
    if (cursors.size >= 100) throw new FinanceError("Некорректная пагинация выписки Т-Банка", 502);
    const raw = await tbankGet("api/v1/statement", { accountNumber: cfg.accountNumber, from: from.toISOString(), to: to.toISOString(),
      operationStatus: "Transaction", limit: "1000", ...(cursor ? { cursor } : {}) });
    const page = z.object({ operations: z.array(z.unknown()).default([]), nextCursor: z.string().nullish() }).safeParse(raw);
    if (!page.success) throw new FinanceError("Некорректный формат выписки Т-Банка", 502);
    for (const row of page.data.operations) {
      const normalized = normalizeTbankOperation(row, cfg.accountNumber);
      if (normalized) incoming.push(normalized);
    }
    if (!page.data.nextCursor || !page.data.operations.length) break;
    if (cursors.has(page.data.nextCursor)) throw new FinanceError("Т-Банк повторил страницу выписки", 502);
    cursors.add(page.data.nextCursor);
    cursor = page.data.nextCursor;
  }
  return incoming;
}

export async function fetchTbankBalance(): Promise<BankBalance> {
  const cfg = tbankConfig();
  const raw = await tbankGet("api/v4/bank-accounts", {});
  const list = z.array(z.object({ accountNumber: z.string(), currency: z.union([z.string(), z.number()]).nullish(),
    balance: z.object({ otb: z.union([z.number(), z.string()]).nullish() }).nullish() })).safeParse(raw);
  if (!list.success) throw new FinanceError("Некорректный список счетов Т-Банка", 502);
  const account = list.data.find(a => a.accountNumber === cfg.accountNumber);
  if (!account) throw new FinanceError("Счет TBANK_ACCOUNT_NUMBER не найден среди счетов токена", 503);
  const currency = String(account.currency ?? "RUB");
  if (!RUBLE_CODES.includes(currency.toUpperCase())) throw new FinanceError("Счет Т-Банка не рублевый: сверка поддерживает только рубли", 503);
  if (account.balance?.otb === null || account.balance?.otb === undefined) throw new FinanceError("Т-Банк не вернул доступный остаток", 502);
  return { accountNumber: cfg.accountNumber, balanceMinor: signedMinor(account.balance.otb), currency: "RUB" };
}
