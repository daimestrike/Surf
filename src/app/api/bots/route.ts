import { NextRequest, NextResponse } from "next/server";
import { formatManagerIds, parseManagerIds } from "@/lib/notify-manager";
import { prisma } from "@/lib/prisma";
import { getSession, denyUnlessSuperAdmin } from "@/lib/auth";
import { verifyBotToken, maskToken } from "@/lib/bot-token";
import { parseMenu } from "@/lib/bot-menu";
import { MODULES, parseModules, type ModuleKey } from "@/bot/types";
import { makeInviteCode } from "@/lib/invite";

/** Что отдаём наружу. Токен целиком не показываем никогда — только маску */
function present(bot: {
  id: string; token: string; username: string; displayName: string; enabled: boolean;
  modules: string; isPrimary: boolean; order: number; managerTelegramId: string;
  aiModel: string; aiPromptExtra: string; coffeePrompt: string; botMenu: string; joinCode: string;
  notifyOkAt: Date | null; notifyError: string; notifyErrorAt: Date | null; canReadAllGroups: boolean;
}) {
  const envToken = (process.env.BOT_TOKEN || "").trim();
  const effective = bot.token.trim() || (bot.isPrimary ? envToken : "");
  return {
    id: bot.id,
    username: bot.username,
    displayName: bot.displayName,
    enabled: bot.enabled,
    modules: parseModules(bot.modules),
    isPrimary: bot.isPrimary,
    order: bot.order,
    managerTelegramId: bot.managerTelegramId,
    aiModel: bot.aiModel,
    aiPromptExtra: bot.aiPromptExtra,
    coffeePrompt: bot.coffeePrompt,
    menu: parseMenu(bot.botMenu),
    joinCode: bot.joinCode,
    botToken: maskToken(effective),
    botTokenSet: !!effective,
    // Откуда взят действующий токен — из панели или из .env на сервере
    botTokenSource: bot.token ? "panel" : (bot.isPrimary && envToken ? "env" : "none"),
    notifyOkAt: bot.notifyOkAt,
    notifyError: bot.notifyError,
    notifyErrorAt: bot.notifyErrorAt,
    canReadAllGroups: bot.canReadAllGroups,
  };
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const bots = await prisma.bot.findMany({
    orderBy: [{ isPrimary: "desc" }, { order: "asc" }, { createdAt: "asc" }],
  });
  return NextResponse.json(bots.map(present));
}

export async function POST(req: NextRequest) {
  const denied = await denyUnlessSuperAdmin("Добавление бота");
  if (denied) return denied;

  const body = await req.json().catch(() => ({}));
  const token = String(body.botToken ?? "").trim();
  const modules = Array.isArray(body.modules)
    ? body.modules.filter((m: string): m is ModuleKey => MODULES.includes(m as ModuleKey))
    : [];

  if (!token) {
    return NextResponse.json({ error: "Нужен токен бота из @BotFather" }, { status: 400 });
  }
  if (modules.length === 0) {
    return NextResponse.json({ error: "Выберите хотя бы один модуль — иначе бот не будет ничего уметь" }, { status: 400 });
  }

  // Один и тот же бот дважды — оба экземпляра начнут опрашивать Telegram и
  // станут отбирать обновления друг у друга: часть сообщений будет пропадать.
  //
  // Сравнивать только колонку token мало: у клубного бота она пустая, а
  // действующий токен приходит из BOT_TOKEN окружения — так дубль и проскакивал.
  const existing = await prisma.bot.findMany();
  const envToken = (process.env.BOT_TOKEN || "").trim();
  const sameToken = existing.find(
    (b) => (b.token.trim() || (b.isPrimary ? envToken : "")) === token
  );
  if (sameToken) {
    return NextResponse.json(
      { error: `Этот токен уже занят ботом «${sameToken.displayName}»` },
      { status: 400 }
    );
  }

  const check = await verifyBotToken(token);
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: 400 });

  // Тот же бот под перевыпущенным токеном — тоже конфликт опроса
  const sameBot = existing.find((b) => b.username && b.username === check.username);
  if (sameBot) {
    return NextResponse.json(
      { error: `@${check.username} уже добавлен как «${sameBot.displayName}»` },
      { status: 400 }
    );
  }

  const count = await prisma.bot.count();
  const bot = await prisma.bot.create({
    data: {
      token,
      username: check.username ?? "",
      displayName: String(body.displayName ?? "").trim() || check.name || check.username || "бот",
      modules: JSON.stringify(modules),
      // Клубный бот назначается один раз — первым; новые им не становятся
      isPrimary: count === 0,
      order: count,
      managerTelegramId: formatManagerIds(parseManagerIds(String(body.managerTelegramId ?? ""))),
      joinCode: makeInviteCode(10),
    },
  });

  return NextResponse.json({
    ...present(bot),
    // Процесс ботов подхватит нового в течение 20 секунд — перезапустится сам
    notice: "Бот добавлен. Он начнёт отвечать в течение 20 секунд, когда процесс перезапустится.",
  });
}
