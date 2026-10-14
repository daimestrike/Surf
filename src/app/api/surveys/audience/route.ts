import { NextRequest, NextResponse } from "next/server";
import { denyUnlessSuperAdmin } from "@/lib/auth";
import { resolveAudience } from "@/lib/surveys";

/** Сколько человек получат опрос — конструктор показывает до отправки */
export async function POST(req: NextRequest) {
  const denied = await denyUnlessSuperAdmin("Опросы");
  if (denied) return denied;
  const b = await req.json().catch(() => ({}));
  const people = await resolveAudience({
    audience: String(b.audience ?? "all"),
    audienceRef: Array.isArray(b.audienceRef) ? JSON.stringify(b.audienceRef) : String(b.audienceRef ?? ""),
    eventId: b.eventId ? String(b.eventId) : null,
  });
  return NextResponse.json({ count: people.length, sample: people.slice(0, 6).map(p => `${p.firstName} ${p.lastName ?? ""}`.trim()) });
}
