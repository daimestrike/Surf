import type { Context, Telegraf } from "telegraf";
import type { Message } from "telegraf/types";
import { prisma } from "../lib/prisma";
import { askAI } from "../lib/ai";
import { getManagerChatIds, isBotManager } from "../lib/notify-manager";
import { leadBotId } from "../lib/lead-catch";
import {
  chatNotice, detectAds, findStopWord, incidentNotice, parseStopWords, rulesGreeting, rulesMessage,
  suspicionSignals, REPEAT_OFFENDER, type IncidentAction, type IncidentKind,
} from "../lib/chat-moderation";
import type { BotRuntime, ManagerKeyboard } from "./types";

/**
 * Порядок в чатах для бота-ловца: удаляет рекламу и сообщения со стоп-словами,
 * отвечает правилами на /rules, показывает их новичкам и сообщает менеджеру.
 *
 * Всё включается в панели отдельно для каждого чата и по умолчанию выключено:
 * без явного решения бот в группу не пишет и ничего не удаляет.
 */

type ChatSettings = {
  chatId: string; title: string; moderate: boolean; stopWords: string;
  rules: string; rulesOnJoin: boolean; notifyIncidents: boolean;
};

const ADMINS_TTL_MS = 10 * 60_000;
/** Сообщение в чат об удалении — не чаще раза в полторы минуты на чат, само исчезает через минуту */
const CHAT_NOTICE_GAP_MS = 90_000;
const CHAT_NOTICE_TTL_MS = 60_000;
/** Правила по /rules — не чаще раза в минуту: иначе их можно «заспамить» командой */
const RULES_GAP_MS = 60_000;
/** Приветствие ждёт, пока вступят все, кто вступает пачкой, — одно сообщение на всех */
const GREET_DEBOUNCE_MS = 15_000;
/** Уведомлений менеджеру — не больше 30 в час на чат: волна спама не должна заваливать личку */
const NOTIFY_PER_HOUR = 30;
/** «Нет прав удалять» — напоминаем не чаще раза в 6 часов */
const RIGHTS_GAP_MS = 6 * 3600_000;

export function createModeration(rt: BotRuntime) {
  const { bot, cfg } = rt;
  const admins = new Map<string, { ids: Set<number>; at: number }>();
  const lastChatNotice = new Map<string, number>();
  const lastRules = new Map<string, number>();
  const lastRightsNotice = new Map<string, number>();
  const notifyLog = new Map<string, number[]>();
  const greetings = new Map<string, { names: string[]; timer: NodeJS.Timeout }>();
  const lastGreeting = new Map<string, number>();

  const chains = new Map<string, Promise<unknown>>();
  /** Выполнить по очереди с остальными задачами того же ключа */
  function serial<T>(key: string, work: () => Promise<T>): Promise<T> {
    const prev = chains.get(key) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(work);
    chains.set(key, next);
    next.finally(() => { if (chains.get(key) === next) chains.delete(key); }).catch(() => {});
    return next;
  }

  const log = (m: string) => console.log(`[moderation][${cfg.displayName}] ${m}`);
  const fail = (m: string, e: unknown) => console.error(`[moderation][${cfg.displayName}] ${m}: ${(e as Error).message}`);

  /** Админы чата: их сообщения не трогаем. Заодно узнаём, может ли бот удалять */
  async function chatAdmins(chatId: string): Promise<Set<number>> {
    const cached = admins.get(chatId);
    if (cached && Date.now() - cached.at < ADMINS_TTL_MS) return cached.ids;
    try {
      const list = await bot.telegram.getChatAdministrators(chatId);
      const ids = new Set(list.map(a => a.user.id));
      admins.set(chatId, { ids, at: Date.now() });
      return ids;
    } catch (e) {
      fail(`админы ${chatId}`, e);
      return cached?.ids ?? new Set();
    }
  }

  /** Сотрудники и действующие резиденты клуба пишут без модерации */
  async function isClubMember(telegramId: string): Promise<boolean> {
    const u = await prisma.user.findUnique({ where: { telegramId }, select: { isStaff: true, stage: true, status: true } });
    return !!u && u.status !== "blocked" && (u.isStaff || u.stage !== "left");
  }

  function underNotifyLimit(chatId: string): boolean {
    const now = Date.now();
    const recent = (notifyLog.get(chatId) ?? []).filter(t => now - t < 3600_000);
    if (recent.length >= NOTIFY_PER_HOUR) { notifyLog.set(chatId, recent); return false; }
    recent.push(now);
    notifyLog.set(chatId, recent);
    return true;
  }

  /**
   * Менеджеру — от самого ловца, если у него вписан получатель. Иначе от бота
   * продаж или основного: кнопка «Заблокировать» работает в любом из них
   */
  async function notifyIncident(text: string, keyboard?: ManagerKeyboard) {
    if ((await getManagerChatIds(cfg.id)).length && (await rt.notifyManager(text, undefined, keyboard))) return;
    const { get, primary } = await import("./registry");
    const ownerId = await leadBotId(cfg.id);
    const owner = (ownerId !== cfg.id ? get(ownerId) : undefined) ?? primary();
    if (!owner || owner.cfg.id === cfg.id) return;
    const { notifyManager } = await import("./index");
    await notifyManager(owner.bot, owner.cfg, text, undefined, keyboard);
  }

  /** Короткое сообщение в чат, которое само удалится */
  async function noticeInChat(chatId: string, text: string) {
    const last = lastChatNotice.get(chatId) ?? 0;
    if (Date.now() - last < CHAT_NOTICE_GAP_MS) return;
    lastChatNotice.set(chatId, Date.now());
    try {
      const m = await bot.telegram.sendMessage(chatId, text, { parse_mode: "HTML", disable_notification: true });
      setTimeout(() => { bot.telegram.deleteMessage(chatId, m.message_id).catch(() => {}); }, CHAT_NOTICE_TTL_MS).unref?.();
    } catch (e) { fail(`сообщение в чат ${chatId}`, e); }
  }

  async function report(input: {
    settings: ChatSettings; userId: string; userName: string; username?: string;
    kind: IncidentKind; action: IncidentAction; text: string; reason: string;
  }) {
    const { settings } = input;
    // Запись и номер нарушения — по очереди для каждого человека: спам приходит
    // пачкой, проверки идут параллельно, и без очереди второе и третье сообщение
    // видели бы одно и то же «нарушений за сутки»
    const { incident, count } = await serial(input.userId, async () => {
      const incident = await prisma.catcherIncident.create({
        data: {
          botId: cfg.id, chatId: settings.chatId, chatTitle: settings.title.slice(0, 200),
          userId: input.userId, userName: input.userName.slice(0, 200), kind: input.kind, action: input.action,
          text: input.text.slice(0, 1000), reason: input.reason.slice(0, 200),
        },
      });
      const count = await prisma.catcherIncident.count({
        where: { botId: cfg.id, userId: input.userId, createdAt: { gte: new Date(Date.now() - 86_400_000) } },
      });
      return { incident, count };
    });
    log(`${input.action} ${input.kind} от ${input.userId} в «${settings.title}»${input.reason ? ` (${input.reason})` : ""}`);

    if (input.action === "deleted") {
      await noticeInChat(settings.chatId, chatNotice(input.userName, input.kind, !!settings.rules.trim()));
    }
    if (!settings.notifyIncidents) return;

    // Об одном человеке сообщаем на первом нарушении за сутки и когда он стал
    // повторным нарушителем; о нехватке прав — раз в несколько часов
    if (input.action === "failed") {
      const last = lastRightsNotice.get(settings.chatId) ?? 0;
      if (Date.now() - last < RIGHTS_GAP_MS) return;
      lastRightsNotice.set(settings.chatId, Date.now());
    } else if (count !== 1 && count !== REPEAT_OFFENDER) {
      return;
    }
    if (!underNotifyLimit(settings.chatId)) return;

    const keyboard: ManagerKeyboard | undefined = count >= REPEAT_OFFENDER && /^\d+$/.test(input.userId)
      ? { inline_keyboard: [[{ text: "🚫 Заблокировать в чате", callback_data: `cm:ban:${incident.id}` }]] }
      : undefined;
    await notifyIncident(incidentNotice({ ...input, chatTitle: settings.title, count }), keyboard).catch(e => fail("уведомление", e));
  }

  /**
   * Проверка сообщения. true — сообщение удалено (или должно было быть), дальше
   * его как заявку не разбираем
   */
  async function check(ctx: Context, msg: Message, settings: ChatSettings): Promise<boolean> {
    if (!settings.moderate) return false;
    const chatId = settings.chatId;
    // Автопересылка из привязанного канала и анонимный админ — это сам чат
    if ("is_automatic_forward" in msg && msg.is_automatic_forward) return false;
    const senderChat = "sender_chat" in msg ? msg.sender_chat : undefined;
    if (senderChat && String(senderChat.id) === chatId) return false;

    const from = msg.from;
    if (!from || (from.is_bot && !senderChat)) return false;
    if (!senderChat) {
      if ((await chatAdmins(chatId)).has(from.id)) return false;
      if (await isClubMember(String(from.id))) return false;
    }

    const text = "text" in msg ? msg.text : "caption" in msg ? msg.caption ?? "" : "";
    const entities = "text" in msg ? msg.entities : "caption_entities" in msg ? msg.caption_entities : undefined;
    const userId = String(senderChat?.id ?? from.id);
    const userName = senderChat && "title" in senderChat
      ? senderChat.title
      : `${from.first_name}${from.last_name ? " " + from.last_name : ""}`;
    const username = senderChat && "username" in senderChat ? senderChat.username : from.username;

    let kind: IncidentKind | null = null;
    let reason = "";
    const word = findStopWord(text, parseStopWords(settings.stopWords));
    if (word) {
      kind = "stopword";
      reason = `«${word}»`;
    } else {
      const signals = suspicionSignals({
        text,
        entityTypes: (entities ?? []).map(e => e.type),
        forwarded: "forward_origin" in msg && !!msg.forward_origin,
        hasButtons: "reply_markup" in msg && !!msg.reply_markup,
      });
      // Пост от имени чужого канала — сам по себе признак
      if (senderChat) signals.push("от имени канала");
      if (!signals.length || !text.trim()) return false;
      const verdict = await detectAds(text, messages =>
        askAI(messages, true, cfg.aiModel, { temperature: 0, maxTokens: 120, timeoutMs: 20_000 }));
      if (!verdict.ads) return false;
      kind = "ads";
      reason = [verdict.reason, signals.join(", ")].filter(Boolean).join("; ");
    }

    let action: IncidentAction = "deleted";
    try {
      await ctx.telegram.deleteMessage(chatId, msg.message_id);
    } catch (e) {
      fail(`удалить в ${chatId}`, e);
      action = "failed";
    }
    await report({ settings, userId, userName, username, kind, action, text, reason });
    return true;
  }

  /** /rules в группе — правила чата, если их записали в панели */
  async function answerRules(settings: ChatSettings, replyTo: number): Promise<boolean> {
    if (!settings.rules.trim()) return false;
    const last = lastRules.get(settings.chatId) ?? 0;
    if (Date.now() - last < RULES_GAP_MS) return true;
    lastRules.set(settings.chatId, Date.now());
    await bot.telegram.sendMessage(settings.chatId, rulesMessage(settings.rules), {
      parse_mode: "HTML", disable_notification: true, reply_parameters: { message_id: replyTo, allow_sending_without_reply: true },
    }).catch(e => fail(`правила в ${settings.chatId}`, e));
    return true;
  }

  /**
   * Новички: одно приветствие с правилами на всех, кто вступил за 15 секунд.
   * Прошлое приветствие удаляем — иначе чат обрастает одинаковыми правилами
   */
  function greet(settings: ChatSettings, names: string[]) {
    if (!settings.rulesOnJoin || !settings.rules.trim() || !names.length) return;
    const chatId = settings.chatId;
    const pending = greetings.get(chatId);
    if (pending) { pending.names.push(...names); return; }
    const entry = {
      names: [...names],
      timer: setTimeout(async () => {
        greetings.delete(chatId);
        const shown = entry.names.slice(0, 5);
        const more = entry.names.length - shown.length;
        try {
          const m = await bot.telegram.sendMessage(chatId, rulesGreeting(more > 0 ? [...shown, `ещё ${more}`] : shown, settings.rules), {
            parse_mode: "HTML", disable_notification: true,
          });
          const prev = lastGreeting.get(chatId);
          lastGreeting.set(chatId, m.message_id);
          if (prev) await bot.telegram.deleteMessage(chatId, prev).catch(() => {});
        } catch (e) { fail(`приветствие в ${chatId}`, e); }
      }, GREET_DEBOUNCE_MS),
    };
    entry.timer.unref?.();
    greetings.set(chatId, entry);
  }

  return { check, answerRules, greet };
}

/**
 * Кнопки под уведомлением о нарушителе. Подключаются у каждого бота: если у
 * ловца не вписан менеджер, уведомление шлёт бот продаж или основной — и кнопка
 * должна работать и там. Блокирует всегда сам ловец: он админ в чате
 */
export function registerModerationActions(rt: BotRuntime) {
  const { bot, cfg } = rt;

  bot.action(/^cm:(ban|unban):([a-z0-9]{10,40})$/, async (ctx) => {
    const [, act, incidentId] = ctx.match;
    if (!(await isBotManager(cfg.id, ctx.from?.id))) {
      await ctx.answerCbQuery("Только для менеджеров").catch(() => {});
      return;
    }
    const incident = await prisma.catcherIncident.findUnique({ where: { id: incidentId } });
    const { get } = await import("./registry");
    const catcher = incident ? get(incident.botId) : undefined;
    if (!incident || !catcher) {
      await ctx.answerCbQuery("Бот-ловец сейчас не запущен", { show_alert: true }).catch(() => {});
      return;
    }
    try {
      if (act === "ban") await (catcher.bot as Telegraf).telegram.banChatMember(incident.chatId, Number(incident.userId));
      else await (catcher.bot as Telegraf).telegram.unbanChatMember(incident.chatId, Number(incident.userId), { only_if_banned: true });
    } catch (e) {
      await ctx.answerCbQuery(`Не получилось: ${(e as Error).message.slice(0, 150)}`, { show_alert: true }).catch(() => {});
      return;
    }
    console.log(`[moderation] ${act} ${incident.userId} в «${incident.chatTitle}» — менеджер ${ctx.from?.id}`);
    await ctx.answerCbQuery(act === "ban" ? "Заблокирован" : "Разблокирован").catch(() => {});
    await ctx.editMessageReplyMarkup({
      inline_keyboard: [[act === "ban"
        ? { text: "✅ Заблокирован · разблокировать", callback_data: `cm:unban:${incident.id}` }
        : { text: "🚫 Заблокировать в чате", callback_data: `cm:ban:${incident.id}` }]],
    }).catch(() => {});
  });
}
