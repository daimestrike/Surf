import { denyUnlessSection } from "@/lib/auth";
import { NextResponse } from "next/server";
import { runScheduledBroadcasts } from "@/lib/broadcast-engine";

// Этот endpoint вызывается cron-задачей (например, каждую минуту)
// или встроенным node-cron в боте
export async function POST() {
  const sectionDenied = await denyUnlessSection("broadcasts");
  if (sectionDenied) return sectionDenied;
  await runScheduledBroadcasts();
  return NextResponse.json({ ok: true });
}
