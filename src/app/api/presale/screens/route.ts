import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { denyUnlessSuperAdmin } from "@/lib/auth";
import { loadScreens, isUniqueKind, kindInfo, nextScreenKey, SCREEN_KINDS } from "@/lib/presale-content";

/**
 * Блоки воронки знакомства.
 *
 * Сценарий — это данные, а не код: менеджер добавляет блоки, меняет их местами
 * и убирает лишние. Логические экраны (вопрос, телефон, прощание) в воронке
 * возможны только в одном экземпляре — два вопроса о городе подряд смысла не имеют.
 */
export async function GET(req: NextRequest) {
  // Сценарий бота продаж — только супер-админу
  const denied = await denyUnlessSuperAdmin("Сценарий бота");
  if (denied) return denied;

  const botId = req.nextUrl.searchParams.get("botId") ?? "";
  if (!botId) return NextResponse.json({ error: "Не указан бот" }, { status: 400 });

  // Показываем и выключенные: в панели они нужны, чтобы включить обратно
  return NextResponse.json(await loadScreens(botId, false));
}

export async function POST(req: NextRequest) {
  const denied = await denyUnlessSuperAdmin("Сценарий бота");
  if (denied) return denied;

  const body = await req.json().catch(() => ({}));
  const botId = String(body.botId ?? "").trim();
  const kind = String(body.kind ?? "message");
  if (!botId) return NextResponse.json({ error: "Не указан бот" }, { status: 400 });
  if (!SCREEN_KINDS.some(k => k.kind === kind)) {
    return NextResponse.json({ error: "Неизвестный вид блока" }, { status: 400 });
  }

  const screens = await loadScreens(botId, false);

  if (isUniqueKind(kind) && screens.some(s => s.kind === kind)) {
    return NextResponse.json(
      { error: `Блок «${kindInfo(kind).label}» в воронке уже есть — такой может быть только один` },
      { status: 409 }
    );
  }

  const last = screens[screens.length - 1];
  const screen = await prisma.presaleScreen.create({
    data: {
      botId,
      key: nextScreenKey(screens.map(s => s.key)),
      title: String(body.title ?? "").trim() || kindInfo(kind).label,
      kind,
      text: String(body.text ?? ""),
      buttonLabel: kind === "message" ? "Дальше →" : "",
      order: (last?.order ?? 0) + 10,
    },
  });
  return NextResponse.json(screen, { status: 201 });
}

/**
 * Новый порядок блоков целиком.
 *
 * Списком, а не по одному: перестановка меняет позиции сразу у нескольких
 * блоков, и половина применённых изменений оставила бы воронку перепутанной.
 */
export async function PUT(req: NextRequest) {
  // Сценарий бота продаж — только супер-админу
  const denied = await denyUnlessSuperAdmin("Сценарий бота");
  if (denied) return denied;

  const body = await req.json().catch(() => ({}));
  const botId = String(body.botId ?? "").trim();
  const ids: string[] = Array.isArray(body.ids) ? body.ids.map(String) : [];
  if (!botId || ids.length === 0) return NextResponse.json({ error: "Не указан бот или порядок" }, { status: 400 });

  const mine = await prisma.presaleScreen.findMany({ where: { botId }, select: { id: true } });
  const known = new Set(mine.map(s => s.id));
  if (ids.length !== mine.length || ids.some(id => !known.has(id))) {
    return NextResponse.json({ error: "Список блоков разошёлся — обновите страницу" }, { status: 409 });
  }

  await prisma.$transaction(
    ids.map((id, i) => prisma.presaleScreen.update({ where: { id }, data: { order: (i + 1) * 10 } }))
  );
  return NextResponse.json({ ok: true });
}
