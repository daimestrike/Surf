import { NextResponse } from "next/server";
import { runScheduledBroadcasts } from "@/lib/broadcast-engine";

// Этот endpoint вызывается cron-задачей (например, каждую минуту)
// или встроенным node-cron в боте
export async function POST() {
  await runScheduledBroadcasts();
  return NextResponse.json({ ok: true });
}
