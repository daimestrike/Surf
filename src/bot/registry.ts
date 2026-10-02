import type { Telegraf } from "telegraf";
import { prisma } from "../lib/prisma";
import { createBot } from "./index";
import { parseModules, type BotConfig } from "./types";

/**
 * Реестр ботов процесса.
 *
 * Все боты работают в одном процессе. Отдельный процесс на каждого выглядит
 * проще, но тогда планировщик рассылок запустится столько же раз — а это
 * реальные повторные отправки живым людям. Здесь планировщик остаётся один,
 * а Telegraf спокойно держит несколько независимых экземпляров рядом.
 */

export interface RunningBot {
  cfg: BotConfig;
  bot: Telegraf;
}

const running = new Map<string, RunningBot>();

/**
 * Настройки всех ботов, которых нужно поднять.
 *
 * BOT_TOKEN из окружения достаётся клубному боту, если в панели токен не задан —
 * так клуб продолжает работать на старой настройке, ничего не перенося руками.
 */
export async function loadBotConfigs(): Promise<BotConfig[]> {
  const rows = await prisma.bot.findMany({
    where: { enabled: true },
    orderBy: [{ isPrimary: "desc" }, { order: "asc" }, { createdAt: "asc" }],
  });

  const envToken = (process.env.BOT_TOKEN || "").trim();

  return rows.map((r) => ({
    id: r.id,
    token: r.token.trim() || (r.isPrimary ? envToken : ""),
    username: r.username,
    displayName: r.displayName || r.username || "бот",
    modules: parseModules(r.modules),
    isPrimary: r.isPrimary,
    managerTelegramId: r.managerTelegramId,
    aiModel: r.aiModel,
    aiPromptExtra: r.aiPromptExtra,
    joinCode: r.joinCode,
  }));
}

/** Создаёт экземпляры ботов. Запуск опроса — забота вызывающего */
export function register(configs: BotConfig[]): RunningBot[] {
  const started: RunningBot[] = [];

  for (const cfg of configs) {
    if (!cfg.token) {
      console.error(`[registry] «${cfg.displayName}» пропущен: не задан токен`);
      continue;
    }
    if (cfg.modules.length === 0) {
      console.error(`[registry] «${cfg.displayName}» пропущен: не выбрано ни одного модуля`);
      continue;
    }

    const bot = createBot(cfg);
    const entry = { cfg, bot };
    running.set(cfg.id, entry);
    started.push(entry);
    console.log(`[registry] «${cfg.displayName}» — модули: ${cfg.modules.join(", ")}`);
  }

  return started;
}

export function all(): RunningBot[] {
  return [...running.values()];
}

export function get(botId: string): RunningBot | undefined {
  return running.get(botId);
}

/**
 * Клубный бот — тот, в который ведут ссылки-приглашения. Нужен продажам:
 * оплативший должен попасть именно в клуб, а не обратно в бота продаж.
 */
export function primary(): RunningBot | undefined {
  return [...running.values()].find((r) => r.cfg.isPrimary) ?? [...running.values()][0];
}

/**
 * Отпечаток настроек, влияющих на запуск. Если он изменился — в панели что-то
 * поменяли (добавили бота, сменили токен, переключили модуль), и процесс нужно
 * перезапустить: обработчики регистрируются один раз при создании бота.
 */
export async function settingsFingerprint(): Promise<string> {
  const rows = await prisma.bot.findMany({
    orderBy: { id: "asc" },
    select: { id: true, token: true, enabled: true, modules: true },
  });
  const envToken = (process.env.BOT_TOKEN || "").trim();
  return JSON.stringify(rows.map((r) => [r.id, r.token || envToken, r.enabled, r.modules]));
}
