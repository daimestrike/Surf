import { sendActionVideo } from "../lib/video-notes";
import { prisma } from "../lib/prisma";
import { Telegraf } from "telegraf";
import { Agent } from "https";
import { registerClub } from "./club";
import { registerSales } from "./sales";
import { registerCatcher } from "./catcher";
import { registerModerationActions } from "./chat-moderation";
import { registerRenewals } from "./renewals";
import { registerAttendance } from "./attendance";
import { registerTournament } from "./tournament";
import { deliverToManagers } from "../lib/notify-manager";
import type { BotConfig, BotRuntime, ManagerKeyboard } from "./types";
import { fitTelegramHtml, splitTelegramHtml } from "../lib/tg-html";

/**
 * Сборка бота из его настроек.
 *
 * Раньше бот был один и создавался прямо при импорте этого модуля, а токен брался
 * из окружения — поэтому больше одного бота в процессе быть не могло. Теперь всё
 * приходит параметром, и реестр (см. registry.ts) поднимает столько ботов,
 * сколько заведено в панели.
 *
 * Обработчики живут в модулях: боту подключается только то, что ему разрешено.
 */
export function createBot(cfg: BotConfig): Telegraf {
  // Агент свой у каждого бота: maxSockets 2 — один сокет держит long-polling
  // (25 секунд), второй свободен под отправку. Общий агент на всех означал бы
  // очередь: пока один бот висит на опросе, другой не может ответить.
  const agent = new Agent({ keepAlive: true, maxSockets: 2, keepAliveMsecs: 60000 });
  const bot = new Telegraf(cfg.token, { telegram: { agent } });

  const rt: BotRuntime = {
    bot,
    cfg,
    notifyManager: (text, file, keyboard) => notifyManager(bot, cfg, text, file, keyboard),
  };

  // Перед клубной авторизацией: /start с приглашением и новый посетитель тоже получают приветствие.
  bot.use(async (ctx, next) => {
    const text = ctx.message && "text" in ctx.message ? ctx.message.text : "";
    const command = /^\/start(?:@([A-Za-z0-9_]+))?(?:\s|$)/i.exec(text);
    if (ctx.chat?.type === "private" && command && (!command[1] || command[1].toLowerCase() === ctx.botInfo.username.toLowerCase())) {
      const user = await prisma.user.findUnique({ where: { telegramId: String(ctx.from!.id) }, select: { status: true } });
      if (user?.status !== "blocked") await sendActionVideo(ctx, cfg.id, "start");
    }
    return next();
  });

  /*
   * Ошибка в одном сообщении не должна останавливать бота. По умолчанию
   * Telegraf пробрасывает её из цикла опроса: launch падал, через 5 секунд
   * бот запускался заново — и выбрасывал всё, что резиденты успели написать
   * за это время. Теперь пишем в лог, человеку в личке отвечаем, что
   * не получилось, и работаем дальше. В группы не пишем никогда
   */
  bot.catch(async (err, ctx) => {
    const who = ctx.from ? `TG ${ctx.from.id}` : "без отправителя";
    console.error(`[bot][${cfg.displayName}] ошибка в обработке ${ctx.updateType} (${who}):`, err);
    if (ctx.chat?.type !== "private") return;
    try { await ctx.reply("Что-то пошло не так — попробуйте ещё раз чуть позже. Если повторится, напишите менеджеру."); } catch { /* ответить тоже не вышло */ }
  });

  // Кнопка «Заблокировать» под уведомлением о нарушителе — у любого бота, который его прислал
  registerModerationActions(rt);
  // Ловец — первым из модулей: он только смотрит (или чистит рекламу, если включено) и передаёт сообщение дальше
  if (cfg.modules.includes("catcher")) registerCatcher(rt);
  // Кнопки продлений под утренней сводкой — раньше проверки доступа клуба:
  // нажимает менеджер, и его нажатие не должно уйти в сценарий «незнакомца»
  if (cfg.modules.includes("club")) registerRenewals(rt);
  // «Кто пришёл?» после мероприятия — тоже кнопки менеджера
  if (cfg.modules.includes("club")) registerAttendance(rt);
  if (cfg.modules.includes("club")) registerClub(rt);
  if (cfg.modules.includes("sales")) registerSales(rt);
  if (cfg.modules.includes("tournament")) registerTournament(rt);

  return bot;
}

/**
 * Уведомление менеджеру. Единственная точка отправки: адресат берётся из
 * настроек этого бота в момент отправки, при сбое пробуем ещё раз и записываем
 * причину — панель показывает её в карточке бота.
 */
export async function notifyManager(
  bot: Telegraf,
  cfg: BotConfig,
  text: string,
  file?: { fileId: string; kind: "photo" | "document"; caption?: string },
  keyboard?: ManagerKeyboard
): Promise<boolean> {
  // Длинное Telegram не примет совсем — «message is too long», и менеджер не
  // получал, например, утреннюю сводку о продлениях. Делим по строкам на
  // несколько сообщений; если честно разрезать нельзя — обрезаем с пометкой
  const split = splitTelegramHtml(text);
  const fit = split ? null : fitTelegramHtml(text, "полностью — в панели");
  const parts = split ?? [fit!.text];
  const html = !fit || fit.html;

  /** Одному получателю: все части, файл; при сбое — ещё одна попытка */
  const sendTo = async (chatId: string): Promise<{ ok: boolean; error?: string }> => {
    let sentParts = 0;
    let fileSent = false;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        // При повторе не дублируем уже ушедшие части
        for (let i = sentParts; i < parts.length; i++) {
          const last = i === parts.length - 1;
          await bot.telegram.sendMessage(chatId, parts[i], {
            ...(html ? { parse_mode: "HTML" as const } : {}),
            // Кнопки — под последней частью: там итог, к которому они относятся
            ...(keyboard && last ? { reply_markup: keyboard } : {}),
          });
          sentParts = i + 1;
        }
        if (file && !fileSent) {
          const opts = file.caption ? { caption: file.caption } : {};
          if (file.kind === "photo") await bot.telegram.sendPhoto(chatId, file.fileId, opts);
          else await bot.telegram.sendDocument(chatId, file.fileId, opts);
          fileSent = true;
        }
        return { ok: true };
      } catch (err) {
        const raw = (err as Error).message || String(err);
        console.error(`[notify][${cfg.displayName}] попытка ${attempt} для ${chatId} не прошла: ${raw}`);
        if (attempt === 2) return { ok: false, error: raw };
        await new Promise(r => setTimeout(r, 1500));
      }
    }
    return { ok: false };
  };

  const res = await deliverToManagers(cfg.id, sendTo);
  if (!res.delivered.length && !res.failed.length) {
    console.error(`[notify][${cfg.displayName}] Telegram ID менеджера не указан в настройках — уведомления отправлять некому.`);
  }
  return res.ok;
}
