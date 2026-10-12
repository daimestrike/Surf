import { NextRequest, NextResponse } from "next/server";
import { denyUnlessSuperAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { loadPresaleSettings, type PresaleSettingsData } from "@/lib/presale-settings";
import { MIN_FOLLOWUP_HOURS, MAX_FOLLOWUP_HOURS } from "@/lib/presale-followup";
import { sanitizeTelegramHtml } from "@/lib/tg-html";

export async function GET(req: NextRequest) {
  // Поведение бота продаж — только супер-админу
  const denied = await denyUnlessSuperAdmin("Сценарий бота");
  if (denied) return denied;
  const botId = req.nextUrl.searchParams.get("botId") || "";
  if (!botId || !await prisma.bot.findUnique({ where: { id: botId } })) return NextResponse.json({ error: "Бот не найден" }, { status: 404 });
  return NextResponse.json(await loadPresaleSettings(botId));
}

export async function PATCH(req: NextRequest) {
  // Поведение бота продаж — только супер-админу
  const denied = await denyUnlessSuperAdmin("Сценарий бота");
  if (denied) return denied;
  const body = await req.json().catch(() => null);
  if (!body || typeof body.botId !== "string") return NextResponse.json({ error: "Не указан бот" }, { status: 400 });
  const data: Partial<Omit<PresaleSettingsData, "botId">> = {};
  for (const key of ["replacePrevious", "peopleCarousel", "followupEnabled", "waitingEnabled", "waitingShowPeople"] as const) {
    if (key in body) {
      if (typeof body[key] !== "boolean") return NextResponse.json({ error: "Ожидается переключатель" }, { status: 400 });
      data[key] = body[key];
    }
  }
  for (const key of ["followupHours", "waitingHours"] as const) {
    if (!(key in body)) continue;
    const h = Number(body[key]);
    if (!Number.isInteger(h) || h < MIN_FOLLOWUP_HOURS || h > MAX_FOLLOWUP_HOURS) {
      return NextResponse.json({ error: `Срок — целое число часов от ${MIN_FOLLOWUP_HOURS} до ${MAX_FOLLOWUP_HOURS}` }, { status: 400 });
    }
    data[key] = h;
  }
  for (const key of ["followupText", "waitingText"] as const) {
    if (!(key in body)) continue;
    if (typeof body[key] !== "string") return NextResponse.json({ error: "Ожидается текст" }, { status: 400 });
    // Пустой текст — вернуться к стандартному
    data[key] = sanitizeTelegramHtml(body[key]).slice(0, 2000);
  }
  if (!Object.keys(data).length) return NextResponse.json({ error: "Нет настроек" }, { status: 400 });
  if (!await prisma.bot.findUnique({ where: { id: body.botId } })) return NextResponse.json({ error: "Бот не найден" }, { status: 404 });
  return NextResponse.json(await prisma.presaleSettings.upsert({ where: { botId: body.botId }, create: { botId: body.botId, ...data }, update: data }));
}
