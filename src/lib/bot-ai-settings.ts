import { prisma } from "./prisma";
import type { AISettings } from "./ai";

/** Читаем перед каждым AI-запросом: промпт из панели действует без перезапуска. */
export async function loadBotAISettings(botId: string, fallback: AISettings): Promise<AISettings> {
  const bot = await prisma.bot.findUnique({
    where: { id: botId },
    select: { aiModel: true, aiPromptExtra: true },
  });
  return bot ? { model: bot.aiModel, promptExtra: bot.aiPromptExtra } : fallback;
}
