import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { UPTIME_PAGE_ID, UPTIME_MONITOR_ID, UPTIME_STATUS_URL } from "@/lib/uptime";

/**
 * Состояние бота по данным UptimeRobot.
 *
 * Ходим на сервере, а не из браузера: публичная страница статуса не отдаёт
 * заголовки CORS, и запрос со страницы панели браузер бы отклонил.
 *
 * Эндпоинт неофициальный — им питается сама страница статуса. Поэтому любая
 * его поломка не должна ломать дашборд: не ответил или ответил не тем — отдаём
 * `ok: false`, а карточка остаётся ссылкой на страницу статуса.
 */

interface Monitor {
  monitorId: number;
  name: string;
  statusClass: string;
  lastDowntime: string | null;
  "30dRatio"?: { ratio: string };
}

/** Кэш на минуту: дашборд обновляется каждые 30 секунд, чаще спрашивать незачем */
let cache: { at: number; body: unknown } | null = null;
const TTL = 60_000;

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  if (cache && Date.now() - cache.at < TTL) return NextResponse.json(cache.body);

  const fail = (reason: string) => {
    const body = { ok: false, reason, url: UPTIME_STATUS_URL };
    // Неудачу тоже кэшируем — иначе каждый недоступный ответ ждал бы таймаута
    cache = { at: Date.now(), body };
    return NextResponse.json(body);
  };

  try {
    const res = await fetch(`https://stats.uptimerobot.com/api/getMonitorList/${UPTIME_PAGE_ID}`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(8_000),
      cache: "no-store",
    });
    if (!res.ok) return fail(`HTTP ${res.status}`);

    const data = await res.json();
    const list: Monitor[] = Array.isArray(data?.data) ? data.data : [];
    const monitor = list.find(m => String(m.monitorId) === UPTIME_MONITOR_ID);
    if (!monitor) return fail("Монитор не найден на странице статуса");

    const body = {
      ok: true,
      name: monitor.name,
      // success — работает, danger — лежит, всё остальное (пауза, проверка) — «не знаем»
      state: monitor.statusClass === "success" ? "up" : monitor.statusClass === "danger" ? "down" : "unknown",
      ratio30: monitor["30dRatio"]?.ratio ?? null,
      lastDowntime: monitor.lastDowntime,
      url: UPTIME_STATUS_URL,
    };
    cache = { at: Date.now(), body };
    return NextResponse.json(body);
  } catch (e) {
    return fail((e as Error).message);
  }
}
