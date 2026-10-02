import test from "node:test";
import assert from "node:assert/strict";
import { Telegram } from "telegraf";
import type { Update } from "telegraf/types";
import { prisma } from "../src/lib/prisma";
import { createBot } from "../src/bot";
import type { BotConfig } from "../src/bot/types";

/**
 * Бот не должен писать в группу сам.
 *
 * Раньше на каждое вступление в группу уходило публичное сообщение: резидента
 * приветствовали, а про остальных публиковали служебное «/add <Telegram ID>» —
 * инструкцию для менеджера видели все участники, вместе с числовым ID новичка.
 */

// Только отдельная тестовая база: не запускать против рабочей DATABASE_URL.
assert.match(process.env.DATABASE_URL || "", /^file:\/tmp\/wbsurf-group-test[^/]*\.db$/);

const calls: { method: string; payload: Record<string, unknown> }[] = [];
// Сеть Telegram подменена: тест никогда не пишет реальным людям и группам.
Telegram.prototype.callApi = (async (method: string, payload: Record<string, unknown>) => {
  calls.push({ method, payload });
  return { message_id: 1, chat: { id: 1, type: "private" }, date: 1 };
}) as typeof Telegram.prototype.callApi;

const GROUP = -100500;
const config: BotConfig = {
  id: "club", token: "123:test", username: "club_bot", displayName: "Клуб",
  modules: ["club"], isPrimary: true, managerTelegramId: "", aiModel: "",
  aiPromptExtra: "", joinCode: "",
};

function joined(userId: number, firstName: string): Update {
  return {
    update_id: userId,
    message: {
      message_id: userId, date: 1,
      chat: { id: GROUP, type: "supergroup", title: "Резиденты" },
      from: { id: userId, is_bot: false, first_name: firstName },
      new_chat_members: [{ id: userId, is_bot: false, first_name: firstName }],
    },
  } as unknown as Update;
}

function botAdded(byUserId: number): Update {
  return {
    update_id: 999,
    my_chat_member: {
      chat: { id: GROUP, type: "supergroup", title: "Резиденты" },
      from: { id: byUserId, is_bot: false, first_name: "Менеджер" },
      date: 1,
      old_chat_member: { status: "left", user: { id: 1, is_bot: true, first_name: "Bot" } },
      new_chat_member: { status: "administrator", user: { id: 1, is_bot: true, first_name: "Bot" } },
    },
  } as unknown as Update;
}

/** Всё, что бот отправил бы в саму группу */
const toGroup = () =>
  calls.filter(c => String((c.payload as { chat_id?: unknown }).chat_id) === String(GROUP));

test("Бот молчит в группе", async t => {
  await prisma.bot.create({ data: { id: "club", modules: JSON.stringify(["club"]), isPrimary: true } });
  await prisma.user.create({ data: { id: "res", telegramId: "77", firstName: "Резидент", status: "active" } });

  const bot = createBot(config);
  bot.botInfo = { id: 1, is_bot: true, first_name: "Club", username: "club_bot", can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false };

  await t.test("вступление резидента не порождает сообщений в группу", async () => {
    calls.length = 0;
    await bot.handleUpdate(joined(77, "Резидент"));
    assert.deepEqual(toGroup(), [], "бот написал в группу");
  });

  await t.test("вступление не резидента не порождает сообщений в группу", async () => {
    calls.length = 0;
    await bot.handleUpdate(joined(88, "Новичок"));
    assert.deepEqual(toGroup(), [], "бот написал в группу");
  });

  await t.test("Telegram ID новичка нигде не публикуется", async () => {
    const printed = JSON.stringify(calls);
    assert.ok(!printed.includes("/add 88"), "служебная команда с ID попала в сообщение");
  });

  await t.test("новичок всё равно записан в участники группы", async () => {
    const member = await prisma.groupMember.findUnique({
      where: { chatId_telegramId: { chatId: String(GROUP), telegramId: "88" } },
    });
    assert.equal(member?.firstName, "Новичок");
  });

  await t.test("при добавлении бота инструкция уходит в личку, а не в группу", async () => {
    calls.length = 0;
    await bot.handleUpdate(botAdded(4242));
    assert.deepEqual(toGroup(), [], "бот написал в группу");

    const dm = calls.filter(c => String((c.payload as { chat_id?: unknown }).chat_id) === "4242");
    assert.equal(dm.length, 1, "инструкция не ушла в личку добавившему");
    assert.match(String((dm[0].payload as { text?: unknown }).text), /Команды в группе/);
  });

  await t.test("группа при этом сохранена в базе", async () => {
    const group = await prisma.telegramGroup.findUnique({ where: { chatId: String(GROUP) } });
    assert.equal(group?.isActive, true);
  });
});
