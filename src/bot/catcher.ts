import type { Context } from "telegraf";
import type { Message } from "telegraf/types";
import { prisma } from "../lib/prisma";
import { askAI } from "../lib/ai";
import { queueCatcherSheetSync } from "../lib/catcher-sheet";
import {
  catchLead, catchNotice, detectInterest, messageLink, shouldConsider,
  MIN_TEXT_FOR_AI, type CatchReason,
} from "../lib/lead-catch";
import type { BotRuntime } from "./types";
import { createModeration } from "./chat-moderation";

/** Одного человека проверяем не чаще раза в 5 минут: в живом чате пишут очередями */
const AI_COOLDOWN_MS = 5 * 60 * 1000;

/**
 * Модуль «Ловец заявок». Подключается первым и всегда передаёт сообщение
 * дальше: если у бота есть и клубный модуль, тот получит своё как обычно.
 * Разбор идёт в фоне — ожидание ИИ не должно задерживать остальных.
 */
export function registerCatcher(rt: BotRuntime) {
  const { bot, cfg } = rt;
  const lastAsked = new Map<string, number>();
  const moderation = createModeration(rt);

  // Читает ли бот все сообщения групп без прав админа (Group Privacy выключена).
  // Панель показывает это рядом со списком чатов
  bot.telegram.getMe()
    .then(me => prisma.bot.update({ where: { id: cfg.id }, data: { canReadAllGroups: me.can_read_all_group_messages === true } }))
    .catch(e => console.error(`[catcher][${cfg.displayName}] getMe: ${(e as Error).message}`));

  const isGroupChat = (type?: string) => type === "group" || type === "supergroup";
  const titleOf = (chat: Context["chat"]) => (chat && "title" in chat ? chat.title : "Группа");

  async function rememberChat(chat: NonNullable<Context["chat"]>, isAdmin?: boolean, isActive = true) {
    const chatId = String(chat.id);
    const known = await prisma.catcherChat.findUnique({ where: { botId_chatId: { botId: cfg.id, chatId } } });
    // Бота добавили в чат раньше, чем включили модуль: о правах узнаём у Telegram один раз
    if (isAdmin === undefined && !known) {
      try {
        const me = await bot.telegram.getChatMember(chat.id, bot.botInfo?.id ?? (await bot.telegram.getMe()).id);
        isAdmin = me.status === "administrator" || me.status === "creator";
      } catch { isAdmin = false; }
    }
    const data = { title: titleOf(chat), type: chat.type, isActive, ...(isAdmin !== undefined ? { isAdmin } : {}) };
    return prisma.catcherChat.upsert({
      where: { botId_chatId: { botId: cfg.id, chatId } },
      update: data,
      create: { botId: cfg.id, chatId, ...data, isAdmin: isAdmin ?? false },
    });
  }

  async function notify(lead: Parameters<typeof catchNotice>[0] & { botId: string }, aiReason: string | undefined, revived: boolean) {
    const text = catchNotice(lead, aiReason, revived);
    // Менеджер наверняка уже настроен у бота продаж, на которого заведена заявка.
    // У нового ловца ID менеджера могут ещё не вписать — тогда пишет сам ловец
    if (lead.botId !== cfg.id) {
      const { get } = await import("./registry");
      const owner = get(lead.botId);
      if (owner) {
        const { notifyManager } = await import("./index");
        if (await notifyManager(owner.bot, owner.cfg, text)) return;
      }
    }
    await rt.notifyManager(text);
  }

  async function handle(input: {
    chat: NonNullable<Context["chat"]>;
    from: { id: number; is_bot?: boolean; username?: string; first_name?: string; last_name?: string };
    text: string;
    messageId?: number;
    direct: CatchReason | null;
    settings?: Awaited<ReturnType<typeof rememberChat>>;
  }) {
    const { chat, from, text } = input;
    const settings = input.settings ?? await rememberChat(chat);
    if (!settings.enabled) return;

    let reason: CatchReason | null = input.direct;
    let aiReason: string | undefined;
    if (!reason) {
      if (text.length < MIN_TEXT_FOR_AI) return;
      const key = String(from.id);
      const last = lastAsked.get(key) ?? 0;
      if (Date.now() - last < AI_COOLDOWN_MS) return;
      // Резидентов и уже открытые заявки на ИИ не гоняем — это и деньги, и шум
      if (!(await shouldConsider(key))) return;
      lastAsked.set(key, Date.now());
      // Сперва дешёвый классификатор, большая модель — только если он сомневается
      const verdict = await detectInterest(text, messages =>
        askAI(messages, true, cfg.aiModel, { temperature: 0, maxTokens: 120, timeoutMs: 20_000 }));
      if (!verdict.lead) return;
      reason = "ai";
      aiReason = verdict.reason;
      console.log(`[catcher][${cfg.displayName}] интерес ${from.id}: ${verdict.reason} (${verdict.via})`);
    }

    const caught = await catchLead({
      catcherBotId: cfg.id,
      from,
      chat: { title: titleOf(chat), link: messageLink({ id: chat.id, type: chat.type, username: "username" in chat ? chat.username : undefined }, input.messageId) },
      text,
      reason,
      aiReason,
    });
    if (!caught) return;
    console.log(`[catcher][${cfg.displayName}] ${caught.created ? "новая" : "вернулась"} заявка ${from.id} из «${titleOf(chat)}» (${reason})`);
    await notify(caught.lead, aiReason, !caught.created);
    queueCatcherSheetSync(); // в Google Таблицу — через несколько секунд, если Google подключён
  }

  const background = (work: Promise<unknown>) =>
    work.catch(e => console.error(`[catcher][${cfg.displayName}] ${(e as Error).message}`));

  // Бота добавили в чат, повысили до админа или убрали
  bot.on("my_chat_member", async (ctx, next) => {
    const chat = ctx.chat;
    if (chat && isGroupChat(chat.type)) {
      const status = ctx.myChatMember.new_chat_member.status;
      const inChat = ["member", "administrator", "creator", "restricted"].includes(status);
      background(rememberChat(chat, status === "administrator" || status === "creator", inChat));
    }
    return next();
  });

  // Закрытая группа: «Подать заявку на вступление». Видно, только если бот — админ
  // с правом приглашать. Не одобряем и не отклоняем — это решают админы группы
  bot.on("chat_join_request", async (ctx, next) => {
    const req = ctx.chatJoinRequest;
    if (!req.from.is_bot) {
      background(handle({ chat: req.chat, from: req.from, text: req.bio ?? "", direct: "join_request" }));
    }
    return next();
  });

  /**
   * Сообщение в группе: новички — приветствие с правилами, /rules — правила,
   * дальше чистка рекламы, и только то, что осталось, разбирается как заявка
   */
  async function onGroupMessage(ctx: Context, chat: NonNullable<Context["chat"]>, msg: Message) {
    const settings = await rememberChat(chat);

    if ("new_chat_members" in msg) {
      moderation.greet(settings, msg.new_chat_members.filter(u => !u.is_bot).map(u => u.first_name));
      return;
    }

    const text = "text" in msg ? msg.text : "caption" in msg ? msg.caption ?? "" : "";
    const me = ctx.botInfo;
    const rulesCmd = /^\/rules(?:@([A-Za-z0-9_]+))?(?:\s|$)/i.exec(text);
    if (rulesCmd && (!rulesCmd[1] || rulesCmd[1].toLowerCase() === me?.username.toLowerCase())) {
      await moderation.answerRules(settings, msg.message_id);
      return;
    }

    if (await moderation.check(ctx, msg, settings)) return;

    const from = msg.from;
    // Анонимные админы и каналы пишут от имени чата (sender_chat) — это не люди с улицы
    if (!from || from.is_bot || ("sender_chat" in msg && msg.sender_chat)) return;
    const entities = "text" in msg ? msg.entities : "caption_entities" in msg ? msg.caption_entities : undefined;
    const mentioned = !!me && (entities ?? []).some(e =>
      (e.type === "mention" && text.slice(e.offset, e.offset + e.length).toLowerCase() === `@${me.username.toLowerCase()}`) ||
      (e.type === "text_mention" && e.user.id === me.id));
    const repliedToBot = !!me && "reply_to_message" in msg && msg.reply_to_message?.from?.id === me.id;
    // Команды для бота (/events@бот) — служебные, заявкой не считаем
    if (!text || text.startsWith("/")) return;
    await handle({ chat, from, text, messageId: msg.message_id, direct: mentioned || repliedToBot ? "mention" : null, settings });
  }

  bot.on("message", async (ctx, next) => {
    if (ctx.chat && isGroupChat(ctx.chat.type)) background(onGroupMessage(ctx, ctx.chat, ctx.message));
    return next();
  });

  // Рекламу часто «дописывают» правкой уже после отправки — проверяем и правки
  bot.on("edited_message", async (ctx, next) => {
    const chat = ctx.chat;
    if (chat && isGroupChat(chat.type)) {
      background((async () => {
        const settings = await rememberChat(chat);
        await moderation.check(ctx, ctx.editedMessage, settings);
      })());
    }
    return next();
  });
}
