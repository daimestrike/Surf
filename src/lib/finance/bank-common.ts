import { readFile } from "node:fs/promises";
import { rootCertificates, type SecureContextOptions } from "node:tls";
import { FinanceError } from "./domain";

/** Остаток на счете. Может быть отрицательным (овердрафт) и больше предела суммы счета. */
export type BankBalance = { accountNumber: string; balanceMinor: bigint; currency: string };

/**
 * Т-Банк и Точка используют сертификаты Russian Trusted Root CA, которых нет
 * в стандартном хранилище Node.js. Цепочку добавляем к системной, а не
 * вместо нее; проверка TLS остается обязательной.
 */
export async function bankTls(caPath: string | undefined, bank: string): Promise<SecureContextOptions | undefined> {
  if (!caPath) return undefined;
  try { return { ca: [...rootCertificates, await readFile(caPath, "utf8")] }; }
  catch { throw new FinanceError(`Не удалось прочитать сертификат УЦ для ${bank}`, 503); }
}

/** Десятичная сумма банка в копейки со знаком, без плавающей точки */
export function signedMinor(value: unknown): bigint {
  if (typeof value !== "string" && typeof value !== "number") throw new FinanceError("Банк вернул некорректный остаток", 502);
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value).trim().replace(/\s/g, "").replace(",", "."));
  if (!m) throw new FinanceError("Банк вернул некорректный остаток", 502);
  const minor = BigInt(m[2]) * BigInt(100) + BigInt((m[3] ?? "").padEnd(2, "0"));
  return m[1] ? -minor : minor;
}

export const RUBLE_CODES = ["RUB", "RUR", "643"];

export function pause(ms: number) { return new Promise(resolve => setTimeout(resolve, ms)); }
