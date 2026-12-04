import { readFileSync } from "fs";
import { SignJWT, importPKCS8 } from "jose";

/**
 * Push через Firebase Cloud Messaging (HTTP v1).
 *
 * Ключ сервисного аккаунта Firebase — JSON-файл, путь к нему в
 * FIREBASE_SERVICE_ACCOUNT_FILE. Пока файла нет, push не отправляется вовсе:
 * приложение всё равно получит уведомления, проверяя сервер само (раз в
 * ~15 минут), просто не мгновенно.
 *
 * В push уходит только толчок с текстом уведомления — без данных, которых
 * нет в самом уведомлении.
 */

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

let account: ServiceAccount | null | undefined;
let cached: { token: string; until: number } | null = null;

function serviceAccount(): ServiceAccount | null {
  if (account !== undefined) return account;
  account = loadAccount(process.env.FIREBASE_SERVICE_ACCOUNT_FILE);
  return account;
}

function loadAccount(file: string | undefined): ServiceAccount | null {
  if (!file) return null;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8"));
    if (raw.project_id && raw.client_email && raw.private_key) return raw;
    console.error("[fcm] в файле сервисного аккаунта нет project_id, client_email или private_key");
  } catch (e) {
    console.error("[fcm] не прочитать файл сервисного аккаунта:", (e as Error).message);
  }
  return null;
}

export function pushConfigured(): boolean {
  return serviceAccount() !== null;
}

/** OAuth-токен Google для отправки push; живёт час, берём новый за 5 минут до конца */
async function accessToken(sa: ServiceAccount): Promise<string> {
  if (cached && cached.until > Date.now()) return cached.token;
  const tokenUri = sa.token_uri ?? "https://oauth2.googleapis.com/token";
  const now = Math.floor(Date.now() / 1000);
  const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/firebase.messaging" })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(sa.client_email)
    .setAudience(tokenUri)
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(await importPKCS8(sa.private_key, "RS256"));
  const res = await fetch(tokenUri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Google OAuth: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  const json = await res.json() as { access_token: string; expires_in: number };
  cached = { token: json.access_token, until: Date.now() + (json.expires_in - 300) * 1000 };
  return json.access_token;
}

export type PushResult = "sent" | "invalid_token" | "failed";

/** Отправить толчок на одно устройство. Данные — только строки (требование FCM) */
export async function sendPush(token: string, data: Record<string, string>): Promise<PushResult> {
  const sa = serviceAccount();
  if (!sa) return "failed";
  try {
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
      method: "POST",
      headers: { authorization: `Bearer ${await accessToken(sa)}`, "content-type": "application/json" },
      body: JSON.stringify({
        message: {
          token,
          data,
          // Высокий приоритет — чтобы push разбудил телефон, а не ждал окна обслуживания
          android: { priority: "HIGH", ttl: "86400s" },
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) return "sent";
    const text = await res.text();
    // Приложение удалили или токен сменился — больше на него не шлём
    if (res.status === 404 || text.includes("UNREGISTERED") || (res.status === 400 && text.includes("registration token"))) {
      return "invalid_token";
    }
    console.error(`[fcm] HTTP ${res.status}: ${text.slice(0, 300)}`);
    return "failed";
  } catch (e) {
    console.error("[fcm] не отправлено:", (e as Error).message);
    return "failed";
  }
}
