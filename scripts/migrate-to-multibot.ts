/**
 * Разовый перенос настроек единственного бота в таблицу Bot.
 *
 * Зачем: раньше бот был один, его токен и настройки лежали в строке
 * BotSettings с id="singleton". Теперь ботов может быть несколько, и настройки
 * у каждого свои. Этот скрипт заводит из старой строки первого — клубного —
 * бота, ничего не теряя.
 *
 * Старые колонки читаются сырым SQL: к моменту запуска они ещё есть в базе,
 * но в схеме Prisma их может уже не быть.
 *
 * Запуск:  npx tsx scripts/migrate-to-multibot.ts
 * Повторный запуск безопасен: если клубный бот уже заведён, скрипт ничего не делает.
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/** Значения старой строки настроек. Все колонки могли быть уже удалены — отсюда Partial */
type Legacy = Partial<{
  aiModel: string;
  aiPromptExtra: string;
  managerTelegramId: string;
  botToken: string;
  botDisplayName: string;
  botUsername: string;
  botMenu: string;
  joinCode: string;
  notifyOkAt: string | null;
  notifyError: string;
  notifyErrorAt: string | null;
}>;

async function main() {
  const existing = await prisma.bot.findMany();
  if (existing.length > 0) {
    console.log(`Боты уже заведены (${existing.length}) — переносить нечего.`);
    for (const b of existing) {
      console.log(`  · ${b.displayName || b.username || b.id} — модули ${b.modules}${b.isPrimary ? ", клубный" : ""}`);
    }
    return;
  }

  let legacy: Legacy = {};
  try {
    const rows = await prisma.$queryRawUnsafe<Legacy[]>(
      `SELECT * FROM BotSettings WHERE id = 'singleton'`
    );
    legacy = rows[0] ?? {};
  } catch (e) {
    // Таблицы нет вовсе — значит база новая, заводим бота с нуля
    console.log("Старых настроек не нашлось:", (e as Error).message);
  }

  const bot = await prisma.bot.create({
    data: {
      // Пустой токен — законное значение: бот возьмёт BOT_TOKEN из окружения
      token: (legacy.botToken ?? "").trim(),
      username: (legacy.botUsername ?? "").trim(),
      displayName: (legacy.botDisplayName ?? "").trim() || "Бот клуба",
      enabled: true,
      modules: JSON.stringify(["club"]),
      isPrimary: true,
      order: 0,
      aiModel: legacy.aiModel || "openai/gpt-5.4-nano",
      aiPromptExtra: legacy.aiPromptExtra ?? "",
      managerTelegramId: (legacy.managerTelegramId ?? "").trim(),
      botMenu: legacy.botMenu ?? "",
      joinCode: (legacy.joinCode ?? "").trim(),
      notifyOkAt: legacy.notifyOkAt ? new Date(legacy.notifyOkAt) : null,
      notifyError: legacy.notifyError ?? "",
      notifyErrorAt: legacy.notifyErrorAt ? new Date(legacy.notifyErrorAt) : null,
    },
  });

  console.log("Клубный бот заведён:");
  console.log(`  имя:      ${bot.displayName}`);
  console.log(`  username: ${bot.username ? "@" + bot.username : "— (Telegram подскажет при запуске)"}`);
  console.log(`  токен:    ${bot.token ? "из панели" : "из окружения BOT_TOKEN"}`);
  console.log(`  менеджер: ${bot.managerTelegramId || "не указан"}`);
  console.log(`  код:      ${bot.joinCode || "— (появится при запуске)"}`);
  console.log(`  модули:   ${bot.modules}`);
}

main()
  .catch((e) => {
    console.error("Перенос не удался:", e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
