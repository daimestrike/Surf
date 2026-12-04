import type { PushResult } from "./fcm";

/**
 * Push через RuStore — для телефонов без сервисов Google (и вместе с Firebase,
 * если на телефоне есть оба: приложение покажет уведомление один раз).
 *
 * В .env: RUSTORE_PUSH_PROJECT_ID — id проекта push в консоли RuStore,
 * RUSTORE_PUSH_TOKEN — сервисный токен проекта. Пока их нет, RuStore не используется.
 */

function config() {
  const projectId = process.env.RUSTORE_PUSH_PROJECT_ID?.trim();
  const token = process.env.RUSTORE_PUSH_TOKEN?.trim();
  return projectId && token ? { projectId, token } : null;
}

export function rustoreConfigured(): boolean {
  return config() !== null;
}

/** Толчок с данными уведомления на одно устройство (только data — показывает приложение) */
export async function sendRuStorePush(deviceToken: string, data: Record<string, string>): Promise<PushResult> {
  const cfg = config();
  if (!cfg) return "failed";
  try {
    const res = await fetch(`https://vkpns.rustore.ru/v1/projects/${encodeURIComponent(cfg.projectId)}/messages:send`, {
      method: "POST",
      headers: { authorization: `Bearer ${cfg.token}`, "content-type": "application/json" },
      body: JSON.stringify({ message: { token: deviceToken, data, android: { ttl: "86400s" } } }),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) return "sent";
    const text = await res.text();
    // Токен устарел или приложение удалено — больше на него не шлём
    if (res.status === 404 || (res.status === 400 && text.includes("INVALID_ARGUMENT") && text.toLowerCase().includes("token"))) {
      return "invalid_token";
    }
    console.error(`[rustore] HTTP ${res.status}: ${text.slice(0, 300)}`);
    return "failed";
  } catch (e) {
    console.error("[rustore] не отправлено:", (e as Error).message);
    return "failed";
  }
}
