import { sendVideoNote } from "../lib/video-notes";
import cron from "node-cron";
import http from "http";
import { runScheduledBroadcasts, recoverStuckBroadcasts } from "@/lib/broadcast-engine";
import { buildMembershipDigestWithActions } from "@/lib/membership-digest";
import { renewalKeyboard } from "./renewals";
import { attendanceKeyboard } from "./attendance";
import { buildAttendanceAsks } from "@/lib/attendance-reminder";
import {
  finishOnboarding, sendResidentTasks, sendTaskDigest, sendPaymentReminders,
  sendGroupMeetingReminders, sendMeetingReminders, sendEventReminders,
} from "@/lib/crm-automation";
import { notifyManager } from "./index";
import { primeMenuCache } from "@/lib/bot-menu";
import { sendPresaleFollowups, sendPresaleWaiting, type FollowupSender, type WaitingSender } from "@/lib/presale-followup";
import { photoSource } from "@/lib/uploads";
import { verifyBotToken } from "@/lib/bot-token";
import { getManagerChatIds, recordNotifyResult, explainTelegramError } from "@/lib/notify-manager";
import { prisma } from "@/lib/prisma";
import { ensureSchema } from "@/lib/schema-guard";
import { syncCatcherSheet } from "@/lib/catcher-sheet";
import { syncLeadsToCrm } from "@/lib/crm/service";
import { makeInviteCode } from "@/lib/invite";
import { loadBotConfigs, register, all, get, primary, settingsFingerprint, type RunningBot } from "./registry";

/**
 * Процесс ботов.
 *
 * Ботов может быть несколько — все живут здесь, каждый со своим токеном и своим
 * набором модулей. Планировщик рассылок и HTTP-мост при этом одни на процесс.
 */
async function main() {
  // Новые колонки — до первого чтения резидентов: без них Prisma падает на любом запросе
  await ensureSchema();
  const configs = await loadBotConfigs();
  if (configs.length === 0) {
    console.error("[bot] в панели не заведено ни одного бота — запускать нечего");
    process.exit(1);
  }

  const bots = register(configs);
  if (bots.length === 0) {
    console.error("[bot] ни один бот не смог запуститься — проверьте токены и модули в панели");
    process.exit(1);
  }

  for (const entry of bots) {
    launchWithRetry(entry);
    // Держим настройку кнопок в памяти: нажатие распознаётся ещё до первого ответа
    primeMenuCache(entry.cfg.id);
    checkManagerReachable(entry);
    rememberBotIdentity(entry);
  }

  watchSettingsChanges();
  startBridge();
  startScheduler();

  const stop = (signal: string) => {
    for (const { bot } of all()) { try { bot.stop(signal); } catch {} }
    process.exit(0);
  };
  process.once("SIGINT", () => stop("SIGINT"));
  process.once("SIGTERM", () => stop("SIGTERM"));
}

/**
 * Сеть блокирует часть новых соединений к Telegram — первый getMe при launch
 * может таймаутить. Не роняем процесс, а ретраим запуск до успеха.
 */
function launchWithRetry({ cfg, bot }: RunningBot) {
  (async () => {
    for (let attempt = 1; ; attempt++) {
      try {
        // Старые сообщения выбрасываем только при первом запуске процесса.
        // Повторная попытка — после сбоя сети: то, что пришло за эти секунды,
        // резиденты ждут, терять его нельзя
        await bot.launch({ dropPendingUpdates: attempt === 1, allowedUpdates: [] as never, polling: { timeout: 3 } } as never);
        console.log(`[bot] «${cfg.displayName}» запущен`);
        return;
      } catch (e) {
        console.error(`[launch][${cfg.displayName}] попытка ${attempt} не удалась: ${(e as Error).message}`);
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  })();
}

/**
 * Изменения в панели — перезапускаемся, pm2 поднимет процесс заново.
 * Обработчики регистрируются один раз при создании бота, поэтому переключение
 * модулей или добавление бота на лету не подхватить.
 */
function watchSettingsChanges() {
  let active = "";
  settingsFingerprint().then((f) => (active = f)).catch(() => {});

  setInterval(async () => {
    try {
      const now = await settingsFingerprint();
      if (active && now !== active) {
        console.log("[registry] настройки ботов изменены в панели — перезапускаюсь");
        process.exit(0);
      }
    } catch {
      // База моргнула — не повод перезапускаться
    }
  }, 15_000).unref?.();
}

// Страховка: сетевые таймауты не должны убивать процесс
process.on("unhandledRejection", (e) => {
  console.error("[unhandledRejection]", (e as Error)?.message ?? e);
});

// Локальный HTTP-мост: веб-панель шлёт сообщения пользователям через процесс бота,
// т.к. прямые соединения к api.telegram.org из нового процесса блокируются сетью.
// Сообщения встают в очередь и уходят, как только освободится сокет (см. tgAgent).
// Ответ на HTTP-запрос отдаётся ТОЛЬКО после реальной отправки: вызывающий
// (журнал рассылок, ответ менеджера) должен видеть доставку, а не постановку в очередь.
const MAX_TRIES = 3;
const RETRY_DELAY_MS = 3000;

interface QueueItem {
  botId: string;
  chatId: string;
  text: string;
  parseMode: string;
  /** Картинка: внешняя ссылка или файл у нас на диске */
  photo?: { url?: string; path?: string };
  /** Несколько картинок — уходят альбомом, текст подписью к первой */
  photos?: Array<{ url?: string; path?: string }>;
  /** Альбом уже доставлен — при повторе шлём только текст, без дубля картинок */
  albumSent?: boolean;
  videoNoteId?: string;
  videoSent?: boolean;
  /** Документ с диска: договор, счёт. Уходит с текстом как подписью */
  document?: { path: string; filename?: string };
  /** Кнопки под текстовым сообщением: например, «Запустить бота» после допуска */
  replyMarkup?: { inline_keyboard: unknown[][] };
  /** Закрепить в чате — правила, опубликованные из панели */
  pin?: boolean;
  /** Отправилось, но закрепить не вышло — сообщаем панели, повторно не шлём */
  warning?: string;
  tries: number;
  done: (result: { ok: boolean; error?: string; videoSent?: boolean; warning?: string }) => void;
}

const sendQueue: QueueItem[] = [];
let queueBusy = false;

/** Telegram отверг сообщение по существу (заблокировал бота, чат не найден) — повтор не поможет */
function isPermanent(e: unknown): boolean {
  const code = (e as { response?: { error_code?: number } })?.response?.error_code;
  return code === 400 || code === 403;
}

async function drainQueue() {
  if (queueBusy) return;
  queueBusy = true;
  while (sendQueue.length > 0) {
    const msg = sendQueue[0];
    try {
      // Бот выбирается на момент отправки: панель могла указать конкретного,
      // а могла не указать никого — тогда шлёт клубный
      const entry = msg.botId ? get(msg.botId) : primary();
      if (!entry) throw new Error("бот не найден или ещё не запущен");

      const source = msg.photo?.url ? { url: msg.photo.url }
        : msg.photo?.path ? { source: msg.photo.path }
        : null;

      // Кнопки (рассылка, «Запустить бота») — под последним сообщением с текстом:
      // у альбома и кружка своих кнопок Telegram не бывает
      const markup = msg.replyMarkup ? { reply_markup: msg.replyMarkup as never } : {};
      const html = { parse_mode: msg.parseMode as never };
      // Если текста нет, а кнопки есть — нужен хоть какой-то текст: без него Telegram не примет сообщение
      const tail = async () => {
        if (msg.text || msg.replyMarkup) await entry.bot.telegram.sendMessage(msg.chatId, msg.text || "👇", { ...html, ...markup });
      };

      if (msg.document) {
        const short = msg.text.length <= 1024;
        await entry.bot.telegram.sendDocument(
          msg.chatId,
          { source: msg.document.path, filename: msg.document.filename },
          { caption: short ? msg.text || undefined : undefined, ...html, ...(short ? markup : {}) }
        );
        if (!short) await tail();
      } else if (msg.videoNoteId) {
        await sendVideoNote(entry.bot.telegram, entry.cfg.id, msg.chatId, msg.videoNoteId);
        msg.videoSent = true;
        await tail();
      } else if (msg.photos && msg.photos.length > 1) {
        // Подпись к альбому ограничена 1024 символами, а кнопок у альбома не бывает —
        // в обоих случаях текст уходит следом отдельным сообщением
        const captioned = msg.text.length <= 1024 && !msg.replyMarkup;
        if (!msg.albumSent) {
          await entry.bot.telegram.sendMediaGroup(msg.chatId, msg.photos.map((p, i) => ({
            type: "photo" as const,
            media: p.url ? p.url : { source: p.path! },
            ...(i === 0 && captioned && msg.text ? { caption: msg.text, ...html } : {}),
          })));
          msg.albumSent = true;
        }
        if (!captioned) await tail();
      } else if (source) {
        // Подпись под фото Telegram ограничивает 1024 символами — длинный
        // анонс отправляем отдельным сообщением, чтобы он не обрезался
        if (msg.text.length <= 1024) {
          await entry.bot.telegram.sendPhoto(msg.chatId, source, { ...(msg.text ? { caption: msg.text, ...html } : {}), ...markup });
        } else {
          await entry.bot.telegram.sendPhoto(msg.chatId, source);
          await tail();
        }
      } else {
        const sent = await entry.bot.telegram.sendMessage(msg.chatId, msg.text, { ...html, ...markup });
        if (msg.pin) {
          await entry.bot.telegram.pinChatMessage(msg.chatId, sent.message_id, { disable_notification: true })
            .catch(e => { msg.warning = `Отправлено, но не закреплено: ${(e as Error).message}`; });
        }
      }
      sendQueue.shift();
      console.log(`[bridge] «${entry.cfg.displayName}» → ${msg.chatId}`);
      msg.done({ ok: true, videoSent: msg.videoSent, ...(msg.warning ? { warning: msg.warning } : {}) });
    } catch (e) {
      const error = (e as Error).message;
      msg.tries += 1;
      console.error(`[bridge] отправка не прошла (попытка ${msg.tries}): ${error}`);
      if (msg.videoNoteId || isPermanent(e) || msg.tries >= MAX_TRIES) {
        sendQueue.shift(); // не блокируем очередь навсегда
        console.error(`[bridge] сдаюсь с сообщением для ${msg.chatId}`);
        msg.done({ ok: false, error: msg.videoSent ? "Кружок доставлен, текст не доставлен" : error, videoSent: msg.videoSent });
      } else {
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
      }
    }
  }
  queueBusy = false;
}

/**
 * Проверяем на старте, доходят ли уведомления до менеджера.
 *
 * Самая частая поломка: после смены токена бот стал другим, а менеджер новому
 * боту ни разу не писал — Telegram не даёт писать первым, и уведомления молча
 * пропадают. Результат кладём в настройки, панель показывает его сразу.
 */
async function checkManagerReachable({ cfg }: RunningBot) {
  try {
    const ids = await getManagerChatIds(cfg.id);
    if (!ids.length) {
      await recordNotifyResult(cfg.id, {
        ok: false,
        error: "Telegram ID менеджера не указан в настройках — уведомления отправлять некому.",
      });
      return;
    }

    // Каждого получателя: новый в списке мог ещё ни разу не написать боту
    const problems: string[] = [];
    for (const chatId of ids) {
      const res = await fetch(
        `https://api.telegram.org/bot${cfg.token}/getChat?chat_id=${encodeURIComponent(chatId)}`
      );
      const data = await res.json();
      if (data.ok) {
        console.log(`[notify][${cfg.displayName}] получатель уведомлений на связи: ${chatId}`);
        continue;
      }
      const error = explainTelegramError(data.description ?? "не удалось проверить получателя");
      console.error(`[notify][${cfg.displayName}] ${chatId}: ${error}`);
      problems.push(ids.length > 1 ? `${chatId}: ${error}` : error);
    }
    if (problems.length) await recordNotifyResult(cfg.id, { ok: false, error: problems.join("\n"), chatId: ids[0] });
  } catch (e) {
    // Сеть могла моргнуть — это не повод пугать менеджера в панели
    console.error(`[notify][${cfg.displayName}] проверка получателя не удалась:`, (e as Error).message);
  }
}

/**
 * Запоминаем @username бота: из него собираются ссылки-приглашения. Спросить
 * Telegram — единственный надёжный способ, руками его вбивать не надо.
 * Заодно на первом запуске заводим общий код самозаписи.
 */
async function rememberBotIdentity({ cfg }: RunningBot) {
  try {
    const identity = await verifyBotToken(cfg.token);
    if (!identity.ok || !identity.username) return;

    const data: { username?: string; joinCode?: string; displayName?: string } = {};
    if (cfg.username !== identity.username) data.username = identity.username;
    if (!cfg.joinCode) data.joinCode = makeInviteCode(10);
    if (!cfg.displayName || cfg.displayName === "бот") data.displayName = identity.name ?? identity.username;

    if (Object.keys(data).length > 0) {
      await prisma.bot.update({ where: { id: cfg.id }, data });
      // Настройки в памяти обновляем тоже: по ним собираются ссылки прямо сейчас
      if (data.username) cfg.username = data.username;
      if (data.joinCode) cfg.joinCode = data.joinCode;
      console.log(`[invite][${cfg.displayName}] ссылки собираются для @${identity.username}`);
    }
  } catch (e) {
    console.error(`[invite][${cfg.displayName}] не удалось узнать имя бота:`, (e as Error).message);
  }
}

function startBridge() {
  http.createServer((req, res) => {
    const json = (code: number, payload: unknown) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
    };

    // Проба живости: по ней рассылки понимают, что процесс бота поднят
    if (req.method === "GET" && req.url === "/health") {
      json(200, { ok: true, queued: sendQueue.length, bots: all().map((b) => b.cfg.displayName) });
      return;
    }

    if (req.method !== "POST" || req.url !== "/send") {
      res.writeHead(404); res.end(); return;
    }

    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      try {
        const { botId, chatId, text, parseMode, photo, photos, videoNoteId, document, replyMarkup, pin } = JSON.parse(body);
        sendQueue.push({
          botId: String(botId ?? ""),
          chatId: String(chatId),
          text,
          parseMode: parseMode || "HTML",
          photo,
          photos: Array.isArray(photos) ? photos.filter((p: { url?: unknown; path?: unknown }) => typeof p?.url === "string" || typeof p?.path === "string").slice(0, 10) : undefined,
          document: document && typeof document.path === "string" ? document : undefined,
          videoNoteId: typeof videoNoteId === "string" ? videoNoteId : undefined,
          replyMarkup: replyMarkup && Array.isArray(replyMarkup.inline_keyboard) ? replyMarkup : undefined,
          pin: pin === true,
          tries: 0,
          done: (result) => json(200, result),
        });
        drainQueue();
      } catch (e) {
        json(400, { ok: false, error: (e as Error).message });
      }
    });
  }).listen(3100, "127.0.0.1", () => console.log("Мост ботов слушает 127.0.0.1:3100"));
}

function startScheduler() {
  // Рассылки, зависшие в "running" после падения процесса, возвращаем в работу при старте
  recoverStuckBroadcasts()
    .then((n) => n > 0 && console.log(`[broadcast] восстановлено зависших рассылок: ${n}`))
    .catch((e) => console.error("Broadcast recovery error:", e));

  // Проверяем запланированные рассылки каждую минуту
  cron.schedule("* * * * *", async () => {
    try {
      await runScheduledBroadcasts();
    } catch (e) {
      console.error("Broadcast scheduler error:", e);
    }
  });

  // Сводка о продлениях — раз в сутки утром по Москве. Уходит менеджеру
  // клубного бота: резидентам о деньгах пишет человек, а не планировщик
  cron.schedule(
    "0 10 * * *",
    async () => {
      try {
        const club = primary();
        if (!club) return;
        // Сводку можно выключить в «Воронка → Настройки»; по умолчанию не шлём
        const settings = await prisma.botSettings.findUnique({ where: { id: "singleton" }, select: { membershipDigest: true } });
        if (!settings?.membershipDigest) return;
        const digest = await buildMembershipDigestWithActions();
        if (!digest) return; // продлевать некого — не будим менеджера пустой сводкой
        // Под сводкой — «🔔 напомнить» и «✅ продлено» по каждому, кого реально продлевают
        await notifyManager(club.bot, club.cfg, digest.text, undefined, renewalKeyboard(digest.actions));
      } catch (e) {
        console.error("Membership digest error:", (e as Error).message);
      }
    },
    { timezone: "Europe/Moscow" }
  );

  // «Кто пришёл?» — утром после мероприятия менеджеру клубного бота: участники
  // без отметки с кнопками «был / не пришёл». Участникам ничего не уходит
  cron.schedule(
    "30 10 * * *",
    async () => {
      try {
        const club = primary();
        if (!club) return;
        for (const ask of await buildAttendanceAsks()) {
          await notifyManager(club.bot, club.cfg, ask.text, undefined, attendanceKeyboard(ask));
        }
      } catch (e) {
        console.error("Attendance reminder error:", (e as Error).message);
      }
    },
    { timezone: "Europe/Moscow" }
  );

  // ── CRM ──────────────────────────────────────────────────────────────────
  const job = (name: string, fn: () => Promise<number>) => async () => {
    try {
      const n = await fn();
      if (n > 0) console.log(`[crm] ${name}: ${n}`);
    } catch (e) {
      console.error(`[crm] ${name}:`, (e as Error).message);
    }
  };

  // Шаги внедрения резиденту — в течение дня, как только наступает срок
  cron.schedule("*/10 9-21 * * *", job("шаги резидентам", sendResidentTasks), { timezone: "Europe/Moscow" });
  // Утро: закрыть выдохшееся внедрение, раздать задачи сотрудникам
  cron.schedule("0 9 * * *", job("внедрение завершено", finishOnboarding), { timezone: "Europe/Moscow" });
  // Google Таблица ловца: этап и ответственный меняются в воронке — подтягиваем.
  // Без подключённого Google ничего не делает
  // Новые заявки — сделками в amoCRM; изменилась анкета — обновляем сделку. Без amoCRM ничего не делает
  cron.schedule("* * * * *", job("заявки в amoCRM", async () => { const r = await syncLeadsToCrm(); return r.created + r.updated; }), { timezone: "Europe/Moscow" });
  cron.schedule("*/5 * * * *", job("таблица ловца", async () => { const r = await syncCatcherSheet(); return r.added + r.updated; }), { timezone: "Europe/Moscow" });
  cron.schedule("5 9 * * *", job("дайджест задач", sendTaskDigest), { timezone: "Europe/Moscow" });
  // Напоминания резидентам об оплате — вместе со сводкой менеджеру, если включены
  cron.schedule("10 10 * * *", job("напоминания об оплате", sendPaymentReminders), { timezone: "Europe/Moscow" });
  // Вечер: о завтрашних встречах — групп и с основателями
  cron.schedule("0 18 * * *", job("встречи групп", sendGroupMeetingReminders), { timezone: "Europe/Moscow" });
  cron.schedule("5 18 * * *", job("встречи с основателями", sendMeetingReminders), { timezone: "Europe/Moscow" });
  // Записавшимся на мероприятия: накануне вечером и за два часа до начала
  cron.schedule("10 18 * * *", job("мероприятия завтра", () => sendEventReminders("tomorrow")), { timezone: "Europe/Moscow" });
  cron.schedule("*/15 7-23 * * *", job("мероприятия скоро", () => sendEventReminders("soon")), { timezone: "Europe/Moscow" });

  // Дожим брошенной воронки знакомства — раз в час в дневное время по Москве,
  // чтобы напоминание не пришло ночью. Шлём через живой экземпляр бота: нужна кнопка
  const followupSender: FollowupSender = async (botId, chatId, text, button) => {
    const entry = get(botId);
    if (!entry) return { ok: false, error: "бот не запущен в этом процессе" };
    try {
      const m = await entry.bot.telegram.sendMessage(chatId, text, {
        parse_mode: "HTML", link_preview_options: { is_disabled: true },
        reply_markup: { inline_keyboard: [[button]] },
      });
      return { ok: true, messageId: m.message_id };
    } catch (e) {
      return { ok: false, error: explainTelegramError((e as Error).message) };
    }
  };
  cron.schedule("0 10-20 * * *", job("дожим воронки", () => sendPresaleFollowups(followupSender)), { timezone: "Europe/Moscow" });

  // Тёплое ожидание после заявки: текст и до трёх карточек резидентов с фото.
  // Чаще, чем дожим — срок здесь считается часами, а не сутками
  const waitingSender: WaitingSender = async (botId, chatId, text, people) => {
    const entry = get(botId);
    if (!entry) return { ok: false, error: "бот не запущен в этом процессе" };
    try {
      await entry.bot.telegram.sendMessage(chatId, text, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
      for (const p of people) {
        const photo = photoSource(p.photoUrl);
        try {
          if (photo) await entry.bot.telegram.sendPhoto(chatId, photo, { caption: p.caption, parse_mode: "HTML" });
          else await entry.bot.telegram.sendMessage(chatId, p.caption, { parse_mode: "HTML" });
        } catch (e) {
          // Одна битая фотография не должна оборвать остальные карточки
          console.error(`[waiting] карточка не ушла: ${(e as Error).message}`);
        }
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: explainTelegramError((e as Error).message) };
    }
  };
  cron.schedule("*/15 9-21 * * *", job("тёплое ожидание", () => sendPresaleWaiting(waitingSender)), { timezone: "Europe/Moscow" });
}

main().catch((e) => {
  console.error("[bot] не удалось запуститься:", e);
  process.exit(1);
});
