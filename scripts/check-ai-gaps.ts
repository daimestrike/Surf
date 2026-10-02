/**
 * Проверка данных у ассистента в группе: он должен отвечать по нашему списку,
 * а не искать что-то в интернете.
 * Запуск: tsx scripts/check-ai-gaps.ts
 */
import { PrismaClient } from "@prisma/client";
import { buildEventsDigest } from "../src/lib/bot-context";
import { askAI } from "../src/lib/ai";

const prisma = new PrismaClient();

async function main() {
  const bot = await prisma.bot.findFirst({ where: { isPrimary: true } });
  const digest = await buildEventsDigest();

  console.log("── Сводка, которая уходит в групповой промт ──");
  console.log(digest);

  // Ровно тот же промт, что собирает бот в группе (club.ts)
  const systemPrompt =
    `Ты — AI-ассистент бизнес-клуба «Квантум». Отвечаешь коротко и по делу в Telegram-группе. ` +
    `Пиши только по-русски; название клуба — «Квантум», никогда латиницей.\n\n` +
    `БЛИЖАЙШИЕ МЕРОПРИЯТИЯ:\n${digest}\n\n` +
    `Отвечай о мероприятиях только по этому списку. Ничего не добавляй от себя: ни дат, ни адресов, ни цен, ` +
    `которых здесь нет — если данных не хватает, скажи, что уточнит менеджер. ` +
    `Записаться можно в личке у бота @${bot?.username}.`;

  console.log("\n── Ответ в группе ──");
  const reply = await askAI(
    [{ role: "system", content: systemPrompt }, { role: "user", content: "Какие ближайшие мероприятия и сколько мест? Где проходит падел?" }],
    false, bot?.aiModel ?? undefined
  );
  console.log(reply.slice(0, 700));
}

main().catch(e => { console.error("ПАДЕНИЕ:", e); process.exit(1); }).finally(() => prisma.$disconnect());
