import { NextRequest, NextResponse } from "next/server";
import { formatManagerIds, parseManagerIds } from "@/lib/notify-manager";
import { prisma } from "@/lib/prisma";
import { getSession, denyUnlessSuperAdmin } from "@/lib/auth";
import { verifyBotToken, maskToken, resetTokenCache } from "@/lib/bot-token";
import { parseMenu, serializeMenu, MENU_KEYS, resetMenuCache, type MenuItem, type MenuKey } from "@/lib/bot-menu";
import { MODULES, parseModules, type ModuleKey } from "@/bot/types";

type BotRow = NonNullable<Awaited<ReturnType<typeof prisma.bot.findUnique>>>;

/** Что отдаём наружу. Токен целиком не показываем никогда — только маску */
function present(bot: BotRow) {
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
    botTokenSource: bot.token ? "panel" : (bot.isPrimary && envToken ? "env" : "none"),
    notifyOkAt: bot.notifyOkAt,
    notifyError: bot.notifyError,
    notifyErrorAt: bot.notifyErrorAt,
    canReadAllGroups: bot.canReadAllGroups,
  };
}

async function setTelegramBotName(token: string, name: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/setMyName`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const data = await res.json();
    return data.ok ? { ok: true } : { ok: false, error: data.description };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const bot = await prisma.bot.findUnique({ where: { id } });
  if (!bot) return NextResponse.json({ error: "Бот не найден" }, { status: 404 });

  return NextResponse.json(present(bot));
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await denyUnlessSuperAdmin("Изменение настроек бота");
  if (denied) return denied;

  const { id } = await params;
  const current = await prisma.bot.findUnique({ where: { id } });
  if (!current) return NextResponse.json({ error: "Бот не найден" }, { status: 404 });

  const body = await req.json();
  const data: Record<string, string | boolean> = {};

  for (const key of ["aiModel", "aiPromptExtra", "coffeePrompt", "managerTelegramId", "displayName"] as const) {
    if (key in body && body[key] !== undefined) data[key] = String(body[key]).trim();
  }
  if (typeof body.enabled === "boolean") data.enabled = body.enabled;

  // Получателей может быть несколько — через запятую. Каждый — только цифры
  if (typeof data.managerTelegramId === "string" && data.managerTelegramId !== "") {
    const parts = data.managerTelegramId.split(/[\s,;]+/).filter(Boolean);
    if (parts.some(p => !/^\d{3,20}$/.test(p))) {
      return NextResponse.json(
        { error: "Telegram ID — это только цифры, без @ и без username. Несколько получателей — через запятую" },
        { status: 400 }
      );
    }
    data.managerTelegramId = formatManagerIds(parseManagerIds(data.managerTelegramId));
  }

  // Набор модулей
  if (body.modules !== undefined) {
    if (!Array.isArray(body.modules)) {
      return NextResponse.json({ error: "Некорректный набор модулей" }, { status: 400 });
    }
    const modules = body.modules.filter((m: string): m is ModuleKey => MODULES.includes(m as ModuleKey));
    if (modules.length === 0) {
      return NextResponse.json({ error: "У бота должен остаться хотя бы один модуль" }, { status: 400 });
    }
    data.modules = JSON.stringify([...new Set(modules)]);
  }

  // Настройка кнопок бота приходит массивом — проверяем и складываем в JSON
  if (body.menu !== undefined) {
    if (!Array.isArray(body.menu)) {
      return NextResponse.json({ error: "Некорректная настройка кнопок" }, { status: 400 });
    }
    const seen = new Set<string>();
    const items: MenuItem[] = [];
    for (const raw of body.menu) {
      const key = String(raw?.key ?? "") as MenuKey;
      if (!MENU_KEYS.includes(key)) {
        return NextResponse.json({ error: `Неизвестная кнопка: ${key}` }, { status: 400 });
      }
      if (seen.has(key)) {
        return NextResponse.json({ error: `Кнопка встречается дважды: ${key}` }, { status: 400 });
      }
      seen.add(key);

      const label = String(raw?.label ?? "").trim();
      const enabled = raw?.enabled !== false;
      // Пустое название сделает кнопку ненажимаемой — Telegram не покажет её текст
      if (enabled && !label) {
        return NextResponse.json({ error: "У видимой кнопки должно быть название" }, { status: 400 });
      }
      if (label.length > 40) {
        return NextResponse.json({ error: `Слишком длинное название кнопки: «${label}»` }, { status: 400 });
      }
      items.push({ key, label, enabled });
    }

    const labels = items.filter(i => i.enabled).map(i => i.label);
    if (new Set(labels).size !== labels.length) {
      return NextResponse.json({ error: "Две видимые кнопки не могут называться одинаково" }, { status: 400 });
    }

    data.botMenu = serializeMenu(items);
  }

  const warnings: string[] = [];
  let newBot: { username?: string; name?: string } | null = null;

  // Смена токена: сохраняем только после того, как Telegram подтвердил его
  // рабочим. Неверный токен оставил бы клуб без бота, поэтому до проверки
  // в базу ничего не пишем.
  if (body.botToken !== undefined) {
    const token = String(body.botToken).trim();

    if (!token) {
      // Пустое поле — возврат к токену из .env на сервере. Осмысленно только
      // для клубного бота: остальным брать оттуда нечего
      if (current.token) {
        if (!current.isPrimary) {
          return NextResponse.json(
            { error: "Без токена этот бот работать не сможет — токен из .env достаётся только клубному боту" },
            { status: 400 }
          );
        }
        data.token = "";
        warnings.push("Токен из панели убран — бот вернётся к токену из .env и перезапустится в течение 20 секунд");
      }
    } else if (token !== current.token) {
      // Действующий токен клубного бота может приходить из окружения, поэтому
      // сравниваем не колонку, а то, чем бот реально пользуется
      const others = await prisma.bot.findMany({ where: { id: { not: id } } });
      const envToken = (process.env.BOT_TOKEN || "").trim();
      const clash = others.find(
        (b) => (b.token.trim() || (b.isPrimary ? envToken : "")) === token
      );
      if (clash) {
        return NextResponse.json({ error: `Этот токен уже занят ботом «${clash.displayName}»` }, { status: 400 });
      }

      const check = await verifyBotToken(token);
      if (!check.ok) return NextResponse.json({ error: check.error }, { status: 400 });

      const sameBot = others.find((b) => b.username && b.username === check.username);
      if (sameBot) {
        return NextResponse.json(
          { error: `@${check.username} уже добавлен как «${sameBot.displayName}»` },
          { status: 400 }
        );
      }

      data.token = token;
      data.username = check.username ?? "";
      newBot = { username: check.username, name: check.name };
    }
  }

  // Имя применяем в Telegram, только если оно действительно поменялось:
  // у setMyName есть лимит частоты
  if (typeof data.displayName === "string" && data.displayName && data.displayName !== current.displayName) {
    const envToken = (process.env.BOT_TOKEN || "").trim();
    const token = (typeof data.token === "string" ? data.token : "") || current.token || (current.isPrimary ? envToken : "");
    if (token) {
      const result = await setTelegramBotName(token, data.displayName);
      if (!result.ok) warnings.push(`Имя не применено в Telegram: ${result.error}`);
    } else {
      warnings.push("Токен бота не задан — имя сохранено локально, но не применено в Telegram");
    }
  }

  const bot = await prisma.bot.update({ where: { id }, data });

  // Сбрасываем кэши, чтобы отправки из панели сразу пошли с новыми настройками
  if (data.token !== undefined) resetTokenCache(id);
  if (data.botMenu !== undefined) resetMenuCache(id);

  return NextResponse.json({ ...present(bot), newBot, warnings });
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await denyUnlessSuperAdmin("Удаление бота");
  if (denied) return denied;

  const { id } = await params;
  const bot = await prisma.bot.findUnique({ where: { id } });
  if (!bot) return NextResponse.json({ error: "Бот не найден" }, { status: 404 });

  // Клубный бот — тот, в который ведут все ссылки-приглашения. Удаление
  // оставило бы резидентов без входа, а продажи — без цели
  if (bot.isPrimary) {
    return NextResponse.json(
      { error: "Клубного бота удалить нельзя — на него завязаны ссылки-приглашения. Его можно только выключить." },
      { status: 400 }
    );
  }

  await prisma.bot.delete({ where: { id } });
  resetTokenCache(id);
  resetMenuCache(id);

  return NextResponse.json({ ok: true });
}
