import { readFileSync } from "fs";
import http2 from "http2";
import { SignJWT, importPKCS8 } from "jose";
import type { PushResult } from "./fcm";

/**
 * Push на iPhone через Apple Push Notification service (HTTP/2, ключ .p8).
 *
 * Настройка — переменные окружения:
 *  - APNS_KEY_FILE — путь к ключу AuthKey_XXXXXXXXXX.p8 (developer.apple.com → Keys);
 *  - APNS_KEY_ID — его Key ID (10 символов);
 *  - APNS_TEAM_ID — Team ID аккаунта разработчика;
 *  - APNS_BUNDLE_ID — bundle id приложения, по умолчанию ru.wbsurf.club.
 *
 * Пока чего-то нет, push на iPhone не уходит, а приложение, как и раньше,
 * забирает уведомления само, когда iOS даёт ему время.
 *
 * Токены сборок из Xcode (sandbox) хранятся с приставкой «dev:» и уходят
 * на песочницу Apple, токены из App Store и TestFlight — на боевой адрес.
 */

const HOST_PROD = "https://api.push.apple.com";
const HOST_DEV = "https://api.sandbox.push.apple.com";
export const APNS_DEV_PREFIX = "dev:";

interface Config { key: string; keyId: string; teamId: string; topic: string }

let config: Config | null | undefined;
let jwt: { token: string; until: number } | null = null;
const sessions = new Map<string, http2.ClientHttp2Session>();
const inFlight = new Map<http2.ClientHttp2Session, number>();

function apnsConfig(): Config | null {
  if (config !== undefined) return config;
  const file = process.env.APNS_KEY_FILE;
  const keyId = process.env.APNS_KEY_ID?.trim();
  const teamId = process.env.APNS_TEAM_ID?.trim();
  config = null;
  if (!file || !keyId || !teamId) return config;
  try {
    const key = readFileSync(file, "utf8");
    if (!key.includes("PRIVATE KEY")) {
      console.error("[apns] в файле ключа нет PRIVATE KEY — нужен AuthKey_*.p8");
      return config;
    }
    config = { key, keyId, teamId, topic: process.env.APNS_BUNDLE_ID?.trim() || "ru.wbsurf.club" };
  } catch (e) {
    console.error("[apns] не прочитать ключ:", (e as Error).message);
  }
  return config;
}

export function apnsConfigured(): boolean {
  return apnsConfig() !== null;
}

/** Токен провайдера: Apple принимает его до часа, не чаще раза в 20 минут — обновляем раз в 50 */
async function providerToken(c: Config): Promise<string> {
  if (jwt && jwt.until > Date.now()) return jwt.token;
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: c.keyId })
    .setIssuer(c.teamId)
    .setIssuedAt()
    .sign(await importPKCS8(c.key, "ES256"));
  jwt = { token, until: Date.now() + 50 * 60_000 };
  return token;
}

/** Одно HTTP/2-соединение на адрес Apple: так просит Apple и так быстрее */
function connection(host: string): http2.ClientHttp2Session {
  const open = sessions.get(host);
  if (open && !open.closed && !open.destroyed) return open;
  const s = http2.connect(host);
  s.on("error", e => console.error("[apns] соединение:", e.message));
  s.on("close", () => { if (sessions.get(host) === s) sessions.delete(host); });
  // Простаивающее соединение не держим: процесс панели живёт долго
  s.setTimeout(10 * 60_000, () => s.close());
  // Без запросов соединение не держит процесс (скрипты и бот завершаются сами)
  s.unref();
  sessions.set(host, s);
  return s;
}

function request(host: string, path: string, headers: Record<string, string>, body: string) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const s = connection(host);
    // Пока ждём ответ Apple, процесс не должен завершиться
    inFlight.set(s, (inFlight.get(s) ?? 0) + 1);
    s.ref();
    const done = () => {
      const left = (inFlight.get(s) ?? 1) - 1;
      if (left > 0) inFlight.set(s, left); else { inFlight.delete(s); s.unref(); }
    };
    const req = s.request({ ":method": "POST", ":path": path, ...headers });
    let status = 0;
    let text = "";
    req.setEncoding("utf8");
    req.setTimeout(15_000, () => req.close(http2.constants.NGHTTP2_CANCEL));
    req.on("response", h => { status = Number(h[":status"]) || 0; });
    req.on("data", chunk => { text += chunk; });
    req.on("end", () => resolve({ status, text }));
    req.on("close", () => { done(); if (!status) reject(new Error("нет ответа")); });
    req.on("error", reject);
    req.end(body);
  });
}

/**
 * Видимое уведомление на iPhone: iOS показывает его сама, даже если
 * приложение выгружено. В данных — id, чтобы приложение не показало
 * то же уведомление второй раз, и link — что открыть по нажатию.
 */
export async function sendApns(stored: string, data: { id: string; kind: string; title: string; body: string; link: string }): Promise<PushResult> {
  const c = apnsConfig();
  if (!c) return "failed";
  const sandbox = stored.startsWith(APNS_DEV_PREFIX);
  const token = sandbox ? stored.slice(APNS_DEV_PREFIX.length) : stored;
  if (!/^[0-9a-f]{32,200}$/i.test(token)) return "invalid_token";

  const payload = {
    aps: {
      alert: data.body ? { title: data.title, body: data.body } : { body: data.title },
      sound: "default",
      // Сообщения, встречи и новости — отдельными стопками, как у уведомлений из самого приложения
      "thread-id": ["chat", "event"].includes(data.kind) ? data.kind : "news",
    },
    ...data,
  };
  try {
    const res = await request(sandbox ? HOST_DEV : HOST_PROD, `/3/device/${token}`, {
      authorization: `bearer ${await providerToken(c)}`,
      "apns-topic": c.topic,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "apns-expiration": String(Math.floor(Date.now() / 1000) + 86_400),
      // Повтор того же уведомления заменит прежнее, а не ляжет рядом
      "apns-collapse-id": data.id.slice(0, 64),
      "content-type": "application/json",
    }, JSON.stringify(payload));
    if (res.status === 200) return "sent";
    const reason = (() => { try { return (JSON.parse(res.text) as { reason?: string }).reason ?? ""; } catch { return ""; } })();
    // Приложение удалили или токен от другой сборки — больше на него не шлём
    if (res.status === 410 || reason === "BadDeviceToken" || reason === "Unregistered" || reason === "DeviceTokenNotForTopic") {
      return "invalid_token";
    }
    if (reason === "ExpiredProviderToken" || reason === "InvalidProviderToken") jwt = null;
    console.error(`[apns] HTTP ${res.status}: ${reason || res.text.slice(0, 200)}`);
    return "failed";
  } catch (e) {
    console.error("[apns] не отправлено:", (e as Error).message);
    return "failed";
  }
}
