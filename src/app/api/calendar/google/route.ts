import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextResponse } from "next/server";
import { fetchCalendarEvents } from "@/lib/calendar";

/** Read-only список ближайших событий из внешнего Google-календаря по приватной iCal-ссылке */
export async function GET() {
  const sectionDenied = await denyUnlessSection("events");
  if (sectionDenied) return sectionDenied;
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const events = await fetchCalendarEvents();
    if (!events) return NextResponse.json({ error: "not_configured" }, { status: 400 });
    return NextResponse.json(events);
  } catch (e) {
    console.error("calendar/google GET:", e);
    const msg = String((e as Error).message ?? e);
    return NextResponse.json({ error: msg }, { status: msg.startsWith("Не удалось загрузить") ? 502 : 500 });
  }
}
