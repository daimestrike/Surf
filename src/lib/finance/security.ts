import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from "node:crypto";
import { FinanceError } from "./domain";
import { required } from "./config";

function key() {
  const raw = required("FINANCE_ENCRYPTION_KEY");
  if (!/^[a-f0-9]{64}$/i.test(raw)) throw new FinanceError("FINANCE_ENCRYPTION_KEY должен содержать 64 шестнадцатеричных символа", 503);
  return Buffer.from(raw, "hex");
}
export function encryptSecret(value: unknown): string {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from("wbsurf-finance:v1"));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(b => b.toString("base64url")).join(".");
}
export function decryptSecret<T>(raw: string): T {
  try {
    const parts = raw.split(".");
    if (parts.length !== 3) throw new Error("cipher");
    const [iv, tag, encrypted] = parts.map(p => Buffer.from(p, "base64url"));
    const decipher = createDecipheriv("aes-256-gcm", key(), iv);
    decipher.setAAD(Buffer.from("wbsurf-finance:v1")); decipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8"));
  } catch { throw new FinanceError("Не удалось прочитать токен: проверьте ключ шифрования или повторите подключение Альфа-Банка", 503); }
}
export function constantEqual(a: string, b: string) {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
