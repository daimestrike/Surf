import type { Context } from "telegraf";
import type { BotRuntime } from "./types";
import { MENU_KEYS, menuMatchSync } from "../lib/bot-menu";
import { answerText, askOther, chooseOption, finishMulti, skipQuestion, toggleOption, type BotStep } from "../lib/surveys";

/**
 * Опросы в клубном боте: кнопки под вопросами и ответы текстом.
 *
 * Подключается после авторизации резидента — отвечать могут только люди
 * из базы, и только на свой опрос (это проверяет lib/surveys по Telegram ID).
 * Обработчик текста стоит раньше ИИ-ассистента: пока опрос ждёт ответ
 * словами, сообщение уходит в опрос, а не в разговор с ботом.
 */
export function registerSurveys({ bot, cfg }: BotRuntime) {
  /** Показать итог шага: ответ вместо кнопок, затем следующий вопрос */
  async function apply(ctx: Context, step: BotStep) {
    if (!step.ok) { await ctx.answerCbQuery(step.notice).catch(() => {}); return; }
    await ctx.answerCbQuery(step.notice).catch(() => {});
    try {
      if (step.edit) await ctx.editMessageText(step.edit, { parse_mode: "HTML" });
      else if (step.keyboard) await ctx.editMessageReplyMarkup(step.keyboard);
    } catch { /* сообщение уже изменено или слишком старое — не страшно */ }
    if (step.next) await ctx.reply(step.next.text, { parse_mode: "HTML", ...(step.next.keyboard ? { reply_markup: step.next.keyboard } : {}) });
  }

  const from = (ctx: Context) => String(ctx.from?.id ?? "");

  bot.action(/^sv:([^:]+):(\d+):(\d+)$/, async ctx => apply(ctx, await chooseOption(ctx.match[1], from(ctx), +ctx.match[2], +ctx.match[3])));
  bot.action(/^svm:([^:]+):(\d+):(\d+)$/, async ctx => apply(ctx, await toggleOption(ctx.match[1], from(ctx), +ctx.match[2], +ctx.match[3])));
  bot.action(/^svd:([^:]+):(\d+)$/, async ctx => apply(ctx, await finishMulti(ctx.match[1], from(ctx), +ctx.match[2])));
  bot.action(/^svo:([^:]+):(\d+)$/, async ctx => apply(ctx, await askOther(ctx.match[1], from(ctx), +ctx.match[2])));
  bot.action(/^svs:([^:]+):(\d+)$/, async ctx => apply(ctx, await skipQuestion(ctx.match[1], from(ctx), +ctx.match[2])));

  bot.on("text", async (ctx, next) => {
    if (ctx.chat?.type !== "private") return next();
    const text = ctx.message.text;
    // Команды и кнопки меню работают как обычно, даже посреди опроса
    if (text.startsWith("/") || MENU_KEYS.some(k => menuMatchSync(cfg.id, k, text))) return next();
    const step = await answerText(String(ctx.from.id), text);
    if (!step) return next();
    if (!step.ok) { await ctx.reply(step.notice); return; }
    if (step.next) await ctx.reply(step.next.text, { parse_mode: "HTML", ...(step.next.keyboard ? { reply_markup: step.next.keyboard } : {}) });
  });
}
