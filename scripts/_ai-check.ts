import { processUserMessage } from "../src/lib/ai";
import { buildBotContext } from "../src/lib/bot-context";
import { prisma } from "../src/lib/prisma";
(async () => {
  const u = await prisma.user.findFirst();
  const context = await buildBotContext(u!.id, u!.firstName ?? "Иван", u!.telegramId ?? "");
  let ok = 0, bad = 0;
  const msgs = ["Привет!", "Какие мероприятия на этой неделе?", "Я злюсь, почему?", "Какая сегодня погода?", "Ищу подрядчика по маркетингу", "Сколько стоит бизнес-завтрак?"];
  for (let round = 0; round < 2; round++) for (const msg of msgs) {
    const r = await processUserMessage({ userMessage: msg, history: [], context, ai: { model: "openai/gpt-5.6-luna", promptExtra: "" } });
    const failed = /произошла ошибка/.test(String(r.reply));
    failed ? bad++ : ok++;
    if (round === 0) console.log(`  ${failed ? "СБОЙ" : "ок  "} | ${msg} -> ${String(r.reply).replace(/\s+/g," ").slice(0,70)}${r.needsManager ? " [менеджер]" : ""}`);
  }
  console.log(`\n  итого за 2 круга: ок ${ok}, сбоев ${bad}`);
  process.exit(0);
})();
