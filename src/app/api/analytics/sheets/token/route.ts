import { NextRequest, NextResponse } from "next/server";
import { denyUnlessAnalytics, denyUnlessSuperAdmin } from "@/lib/auth";
import { getExportToken, rotateExportToken } from "@/lib/analytics-export";

/** Есть ли ссылка для Google Таблиц и какая. Видят те, кому открыта аналитика */
export async function GET() {
  const denied = await denyUnlessAnalytics();
  if (denied) return denied;
  return NextResponse.json({ token: await getExportToken() });
}

/**
 * {enable: true} — выдать новую ссылку (старая перестанет работать),
 * {enable: false} — выключить выгрузку. Только супер-админ: по ссылке видны
 * все цифры клуба и контакты резидентов
 */
export async function POST(req: NextRequest) {
  const denied = await denyUnlessSuperAdmin("Ссылка для Google Таблиц");
  if (denied) return denied;
  const b = await req.json().catch(() => ({}));
  return NextResponse.json({ token: await rotateExportToken(b.enable !== false) });
}
