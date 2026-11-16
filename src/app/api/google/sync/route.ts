import { NextRequest, NextResponse } from "next/server";
import { denyUnlessSuperAdmin } from "@/lib/auth";
import { recreateCatcherSheet, sheetStatus, syncCatcherSheet, SheetError } from "@/lib/catcher-sheet";

export const runtime = "nodejs";

/** «Обновить сейчас» или { recreate: true } — новая таблица вместо удалённой */
export async function POST(req: NextRequest) {
  const denied = await denyUnlessSuperAdmin("Синхронизация таблицы");
  if (denied) return denied;
  const body = await req.json().catch(() => ({}));
  try {
    const result = body?.recreate === true ? await recreateCatcherSheet() : await syncCatcherSheet({ createIfMissing: true });
    return NextResponse.json({ ...result, status: await sheetStatus() });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof SheetError ? e.message : "Не удалось обновить таблицу", status: await sheetStatus() },
      { status: e instanceof SheetError ? e.status : 500 },
    );
  }
}
