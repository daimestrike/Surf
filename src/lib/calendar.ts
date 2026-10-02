import ical, { type VEvent } from "node-ical";
import { prisma } from "./prisma";

/** Событие внешнего календаря в том виде, в каком его читают панель и бот */
export interface CalendarEvent {
  uid: string;
  title: string;
  description: string | null;
  location: string | null;
  start: string;
  end: string | null;
  isFullDay: boolean;
}

/** Google Calendar иногда кладёт в DESCRIPTION готовый HTML (<p>, <br>) вместо чистого текста */
export function htmlDescriptionToText(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

let cache: { ts: number; url: string; events: CalendarEvent[] } | null = null;
const CACHE_TTL = 15 * 60 * 1000;

/**
 * Ближайшие события из внешнего календаря по приватной iCal-ссылке.
 * null — календарь не настроен. Кэш на 15 минут: Google отдаёт 429 при частых запросах.
 */
export async function fetchCalendarEvents(days = 90, limit = 30): Promise<CalendarEvent[] | null> {
  const settings = await prisma.botSettings.findUnique({ where: { id: "singleton" } });
  const icsUrl = settings?.googleCalendarIcsUrl || process.env.GOOGLE_CALENDAR_ICS_URL;
  if (!icsUrl) return null;

  if (cache && cache.url === icsUrl && Date.now() - cache.ts < CACHE_TTL) return cache.events;

  const res = await fetch(icsUrl, { cache: "no-store" });
  if (!res.ok) {
    if (res.status === 429 && cache) return cache.events;
    throw new Error(`Не удалось загрузить календарь: ${res.status}`);
  }
  const data = ical.sync.parseICS(await res.text());

  const from = new Date();
  const to = new Date(from.getTime() + days * 24 * 60 * 60 * 1000);

  const events = Object.values(data)
    .filter((e): e is VEvent => e?.type === "VEVENT")
    .flatMap(e => ical.expandRecurringEvent(e, { from, to }))
    .filter(inst => inst.start >= from && inst.start <= to)
    .sort((a, b) => a.start.getTime() - b.start.getTime())
    .slice(0, limit)
    .map(inst => ({
      uid: `${inst.event.uid}-${inst.start.toISOString()}`,
      title: String(inst.summary || "Без названия"),
      description: inst.event.description ? htmlDescriptionToText(String(inst.event.description)) || null : null,
      location: inst.event.location ? String(inst.event.location) : null,
      start: inst.start.toISOString(),
      end: inst.end ? inst.end.toISOString() : null,
      isFullDay: inst.isFullDay,
    }));

  cache = { ts: Date.now(), url: icsUrl, events };
  return events;
}
