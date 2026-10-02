/**
 * Публичная страница статуса UptimeRobot — куда смотреть, если бот молчит.
 *
 * Ссылку держим здесь, а не в вёрстке: её показывает и дашборд, и серверный
 * маршрут, который спрашивает у страницы текущее состояние.
 */
export const UPTIME_PAGE_ID = process.env.UPTIME_PAGE_ID || "2P80mkTe23";
export const UPTIME_MONITOR_ID = process.env.UPTIME_MONITOR_ID || "803954469";

export const UPTIME_STATUS_URL = `https://stats.uptimerobot.com/${UPTIME_PAGE_ID}/${UPTIME_MONITOR_ID}`;

/** Что показывает дашборд */
export interface UptimeStatus {
  ok: boolean;
  name?: string;
  state?: "up" | "down" | "unknown";
  ratio30?: string | null;
  lastDowntime?: string | null;
  reason?: string;
  url: string;
}
