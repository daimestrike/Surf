import https from "node:https";
import type { SecureContextOptions } from "node:tls";
import { FinanceError } from "./domain";

export class RemoteError extends FinanceError {
  constructor(public remoteStatus: number) { super(`Внешний сервис вернул HTTP ${remoteStatus}. Проверьте доступ и настройки обмена.`, 502); }
}

/** No redirects: credentials and client certificates never follow a Location. */
export async function remoteRequest(url: URL, options: {
  method?: "GET" | "POST" | "PATCH"; headers?: Record<string, string>; body?: string; tls?: SecureContextOptions;
} = {}): Promise<string> {
  const method = options.method ?? "GET";
  for (let attempt = 0; ; attempt++) {
    try {
      return await new Promise<string>((resolve, reject) => {
        const req = https.request(url, { method, ...options.tls, headers: options.headers, rejectUnauthorized: true }, res => {
          const chunks: Buffer[] = []; let size = 0;
          res.on("data", chunk => {
            size += chunk.length;
            if (size > 15_000_000) { res.destroy(); reject(new FinanceError("Ответ интеграции слишком большой", 502)); }
            else chunks.push(Buffer.from(chunk));
          });
          res.on("error", () => reject(new FinanceError("Соединение с внешним сервисом прервано", 502)));
          res.on("end", () => {
            const status = res.statusCode ?? 502;
            if (status < 200 || status >= 300) { reject(new RemoteError(status)); return; }
            resolve(Buffer.concat(chunks).toString("utf8"));
          });
        });
        const timer = setTimeout(() => { req.destroy(); reject(new FinanceError("Внешний сервис не ответил за 30 секунд", 504)); }, 30_000);
        req.on("close", () => clearTimeout(timer));
        req.on("error", (error: NodeJS.ErrnoException) => reject(new FinanceError(/CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(error.code ?? "")
          // Т-Банк и Точка подписаны Russian Trusted Root CA, которого нет в Node.js
          ? "Сертификат внешнего сервиса не прошел проверку. Для Т-Банка и Точки укажите цепочку Russian Trusted Root CA в TBANK_TLS_CA_PATH или TOCHKA_TLS_CA_PATH."
          : "Не удалось подключиться к внешнему сервису. Проверьте адрес и TLS-сертификат.", 502)));
        req.end(options.body);
      });
    } catch (e) {
      if (method !== "GET" || !(e instanceof RemoteError) || ![429, 502, 503, 504].includes(e.remoteStatus) || attempt >= 2) throw e;
      await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
    }
  }
}

export function parseRemoteJson(text: string): unknown {
  try { return JSON.parse(text); } catch { throw new FinanceError("Внешний сервис вернул некорректный JSON", 502); }
}
