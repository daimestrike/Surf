import { sendVideoToTelegram } from "./tg-send";
import { prisma } from "./prisma";
import { photoSource } from "./uploads";
import { parseImages } from "./broadcast-images";
import { broadcastKeyboard, parseBroadcastButtons } from "./broadcast-buttons";
import { mskParts, mskToUtc, num } from "./msk";
import { notifyApp, plainText } from "./mobile/notify";

export { parseMskInput } from "./msk";

export interface SendResult {
  sent: number;
  failed: number;
  errors: string[];
  /** true — рассылка прервана из-за недоступности бота, остаток не отправлен */
  aborted?: boolean;
}

/** Типы событий, по которым срабатывают триггерные рассылки */
export type TriggerType = "on_registration" | "on_payment" | "on_first_join";

const BRIDGE_URL = process.env.BOT_BRIDGE_URL || "http://127.0.0.1:3100";

/** Пауза между сообщениями — чтобы не упереться в лимиты Telegram */
const SEND_DELAY_MS = 50;
/** Через сколько повторить рассылку, если процесс бота был недоступен */
const RETRY_DELAY_MS = 2 * 60 * 1000;
/** Рассылка в статусе "running" без признаков жизни дольше этого времени считается зависшей */
const STUCK_AFTER_MS = 15 * 60 * 1000;
/** Как часто отмечать прогресс длинной рассылки (в получателях) */
const HEARTBEAT_EVERY = 25;

// ─── Мост к процессу бота ─────────────────────────────────────────────────────

type SendOutcome = {
  ok: boolean;
  error?: string;
  /** Процесс бота недоступен — виноват не получатель, отправлять дальше бессмысленно */
  bridgeDown?: boolean;
};

/**
 * Отправляет одно сообщение через процесс бота (локальный HTTP-мост).
 * Мост отвечает только после реальной отправки в Telegram, поэтому ok здесь
 * означает доставку, а не постановку в очередь.
 */
type Markup = ReturnType<typeof broadcastKeyboard>;

async function sendTelegramMessage(telegramId: string, text: string, botId = "", videoNoteId?: string | null, images: string[] = [], replyMarkup?: Markup): Promise<SendOutcome> {
  if (videoNoteId) return sendVideoToTelegram(telegramId, videoNoteId, text, botId, replyMarkup);
  // Картинки мост берёт с диска или по ссылке. Пропавший файл не повод
  // молча слать один текст: такую рассылку честно считаем неотправленной
  const sources = images.map(photoSource);
  if (sources.some(s => !s)) return { ok: false, error: "Картинка рассылки не найдена — загрузите её заново" };
  const photos = sources.map(s => ("url" in s! ? { url: s!.url } : { path: s!.source }));
  try {
    const res = await fetch(`${BRIDGE_URL}/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        botId, chatId: telegramId, text, parseMode: "HTML",
        ...(replyMarkup ? { replyMarkup } : {}),
        ...(photos.length === 1 ? { photo: photos[0] } : photos.length > 1 ? { photos } : {}),
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) return { ok: false, error: `мост вернул HTTP ${res.status}`, bridgeDown: res.status >= 500 };
    const data = await res.json();
    if (!data.ok) return { ok: false, error: data.error ?? "ошибка моста" };
    return { ok: true };
  } catch (e) {
    const err = e as Error;
    // Таймаут — мост жив, но завис на этом сообщении: повторять отправку нельзя,
    // иначе получатель увидит дубль. Всё остальное (ECONNREFUSED, fetch failed) —
    // процесс бота не поднят.
    const timedOut = err.name === "TimeoutError" || err.name === "AbortError";
    return { ok: false, error: err.message, bridgeDown: !timedOut };
  }
}

/**
 * Кнопки рассылки: в личку — нажатием в боте, в группу — ссылкой в личку
 * с ботом (в группе бот не отвечает). Для ссылки нужен username бота
 */
async function keyboardsFor(b: { buttons: string; botId: string }): Promise<{ direct: Markup; group: Markup }> {
  const buttons = parseBroadcastButtons(b.buttons);
  if (!buttons.length) return { direct: undefined, group: undefined };
  const bot = b.botId
    ? await prisma.bot.findUnique({ where: { id: b.botId }, select: { username: true } })
    : await prisma.bot.findFirst({ where: { isPrimary: true }, select: { username: true } });
  return {
    direct: broadcastKeyboard(buttons, { group: false }),
    group: broadcastKeyboard(buttons, { group: true, botUsername: bot?.username }),
  };
}

/** Проверяет, что процесс бота поднят и готов отправлять */
async function bridgeAlive(): Promise<boolean> {
  try {
    const res = await fetch(`${BRIDGE_URL}/health`, { signal: AbortSignal.timeout(3_000) });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Ждёт, пока поднимется процесс бота. Он перезапускается за секунды,
 * поэтому короткого ожидания хватает, чтобы не терять рассылку целиком.
 */
async function waitForBridge(attempts = 3, delayMs = 15_000): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    if (await bridgeAlive()) return true;
    if (i < attempts - 1) await new Promise(r => setTimeout(r, delayMs));
  }
  return false;
}

// ─── Получатели ───────────────────────────────────────────────────────────────

interface Recipient {
  telegramId: string;
  firstName?: string | null;
}

/**
 * Собирает список получателей. Дубли по telegramId отбрасываются —
 * один человек не должен получить рассылку дважды.
 */
async function resolveRecipients(broadcastId: string, recipientType: string, eventId: string | null = null): Promise<Recipient[]> {
  const found: Recipient[] = [];

  if (recipientType === "event") {
    // Записавшиеся на мероприятие: и подтверждённые, и ждущие оплаты — анонс
    // или напоминание нужны обоим. Отменённые записи не в списке
    if (!eventId) return [];
    const regs = await prisma.eventRegistration.findMany({
      where: { eventId, status: { in: ["paid", "pending"] }, user: { status: "active", telegramId: { not: null } } },
      select: { user: { select: { telegramId: true, firstName: true } } },
    });
    found.push(...regs.map(r => ({ telegramId: r.user.telegramId!, firstName: r.user.firstName })));
  } else if (recipientType === "all") {
    const users = await prisma.user.findMany({
      // Карточки без Telegram ID — те, кто ещё не подтвердил себя в боте.
      // Слать им некуда, и в отчёте они выглядели бы как ошибки доставки
      where: { status: "active", telegramId: { not: null } },
      select: { telegramId: true, firstName: true },
    });
    found.push(...users.map(u => ({ telegramId: u.telegramId!, firstName: u.firstName })));
  } else {
    const recs = await prisma.broadcastRecipient.findMany({
      where: { broadcastId },
      include: { user: { select: { telegramId: true, firstName: true } } },
    });
    for (const r of recs) {
      if (r.user?.telegramId) found.push({ telegramId: r.user.telegramId, firstName: r.user.firstName });
      else if (r.customTelegramId) found.push({ telegramId: r.customTelegramId });
    }
  }

  const seen = new Set<string>();
  return found.filter(r => {
    const id = String(r.telegramId).trim();
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/**
 * Рассылка в приложение — тем же людям, что и в Telegram, плюс тем, у кого
 * Telegram нет. Ключ по дню: перезапуск после сбоя бота не пришлёт её дважды,
 * а повторяющаяся рассылка придёт в свой следующий день
 */
async function notifyBroadcastInApp(b: { id: string; name: string; message: string; recipientType: string; eventId: string | null }) {
  let userIds: string[] = [];
  if (b.recipientType === "event") {
    if (!b.eventId) return;
    const regs = await prisma.eventRegistration.findMany({ where: { eventId: b.eventId, status: { in: ["paid", "pending"] }, user: { status: "active" } }, select: { userId: true } });
    userIds = regs.map(r => r.userId);
  } else if (b.recipientType === "all") {
    const users = await prisma.user.findMany({ where: { status: "active" }, select: { id: true } });
    userIds = users.map(u => u.id);
  } else {
    const recs = await prisma.broadcastRecipient.findMany({ where: { broadcastId: b.id, userId: { not: null } }, select: { userId: true } });
    userIds = recs.map(r => r.userId!);
  }
  const lines = plainText(b.message, 600).split("\n").map(l => l.trim()).filter(Boolean);
  // Первая строка рассылки обычно заголовок — её в заголовок уведомления
  const title = lines.length > 1 && lines[0].length <= 80 ? lines.shift()! : "Новости клуба";
  await notifyApp(userIds, {
    kind: "news",
    title,
    body: lines.join(" ") || title,
    link: b.eventId ? `event:${b.eventId}` : "feed",
    dedupeKey: `broadcast:${b.id}:${new Date().toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" })}`,
  });
}

// ─── Выполнение рассылки ──────────────────────────────────────────────────────

/**
 * Выполняет отправку рассылки.
 * claimed — вызывающий уже перевёл рассылку в статус "running" (планировщик).
 */
export async function executeBroadcast(
  broadcastId: string,
  opts: { claimed?: boolean } = {}
): Promise<SendResult> {
  const broadcast = await prisma.broadcast.findUnique({ where: { id: broadcastId } });
  if (!broadcast) return { sent: 0, failed: 0, errors: ["Рассылка не найдена"] };

  if (!opts.claimed) {
    // Атомарно занимаем рассылку: параллельный запуск (веб + бот) не должен
    // отправить одно и то же дважды.
    const claim = await prisma.broadcast.updateMany({
      where: { id: broadcastId, status: { not: "running" } },
      data: { status: "running", lastRunAt: new Date() },
    });
    if (claim.count === 0) return { sent: 0, failed: 0, errors: ["Рассылка уже выполняется"] };
  }

  let sent = 0;
  let failed = 0;
  let aborted = false;
  const errors: string[] = [];

  const log = (telegramId: string, firstName: string | null | undefined, error?: string) =>
    prisma.broadcastLog.create({
      data: {
        broadcastId,
        telegramId,
        firstName: firstName ?? undefined,
        status: error ? "failed" : "sent",
        error,
      },
    });

  const images = parseImages(broadcast.images);
  const { direct, group } = await keyboardsFor(broadcast);

  try {
    if (broadcast.recipientType === "group" && !broadcast.groupChatId) {
      failed = 1;
      errors.push("Не выбрана группа-получатель");
      await log("—", "Группа", "Не выбрана группа-получатель");
    } else if (!(await waitForBridge())) {
      // Процесс бота не поднят — не помечаем всех получателей как failed,
      // а откладываем рассылку целиком (см. finalize).
      aborted = true;
      errors.push("Процесс бота недоступен — рассылка отложена");
      await log("—", null, "Процесс бота недоступен, отправка отложена");
    } else if (broadcast.recipientType === "group") {
      const result = await sendTelegramMessage(broadcast.groupChatId, broadcast.message, broadcast.botId, broadcast.videoNoteId, images, group);
      await log(broadcast.groupChatId, "Группа", result.ok ? undefined : result.error);
      if (result.ok) sent = 1;
      else { failed = 1; errors.push(result.error || "Ошибка отправки в группу"); }
    } else {
      await notifyBroadcastInApp(broadcast);
      const recipients = await resolveRecipients(broadcastId, broadcast.recipientType, broadcast.eventId);
      let processed = 0;

      for (const rec of recipients) {
        await new Promise(r => setTimeout(r, SEND_DELAY_MS));

        // Отмечаемся, чтобы длинная рассылка не была принята за зависшую
        if (++processed % HEARTBEAT_EVERY === 0) {
          await prisma.broadcast.update({ where: { id: broadcastId }, data: { lastRunAt: new Date() } });
        }

        let result = await sendTelegramMessage(rec.telegramId, broadcast.message, broadcast.botId, broadcast.videoNoteId, images, direct);

        // Бот отвалился посреди рассылки — ждём и пробуем этого же получателя ещё раз
        if (!result.ok && result.bridgeDown && await waitForBridge()) {
          result = await sendTelegramMessage(rec.telegramId, broadcast.message, broadcast.botId, broadcast.videoNoteId, images, direct);
        }

        if (!result.ok && result.bridgeDown) {
          // Бот так и не поднялся: обрываем, остаток получателей не трогаем,
          // чтобы не записать им ложные ошибки и не отправить дубли при повторе.
          aborted = true;
          errors.push("Процесс бота недоступен — отправлено не всем");
          await log("—", null, `Отправка прервана: ${result.error}`);
          break;
        }

        await log(rec.telegramId, rec.firstName, result.ok ? undefined : result.error);
        if (result.ok) sent++;
        else { failed++; errors.push(`${rec.telegramId}: ${result.error}`); }
      }
    }
  } catch (e) {
    // Не оставляем рассылку висеть в "running" из-за неожиданной ошибки
    aborted = true;
    errors.push((e as Error).message);
    console.error(`[broadcast ${broadcastId}] ${(e as Error).message}`);
  } finally {
    await finalize(broadcast, sent, aborted);
  }

  return { sent, failed, errors, aborted };
}

/** Проставляет итоговый статус и время следующего запуска */
async function finalize(
  broadcast: { id: string; scheduleType: string; recurringCron: string | null; nextRunAt: Date | null },
  sent: number,
  aborted: boolean
) {
  const isRecurring = broadcast.scheduleType === "recurring" && broadcast.recurringCron;

  let status: string;
  let nextRunAt: Date | null;

  if (aborted && sent === 0) {
    // Ничего не ушло — можно безопасно повторить рассылку целиком
    status = "scheduled";
    nextRunAt = new Date(Date.now() + RETRY_DELAY_MS);
  } else if (isRecurring) {
    status = "scheduled";
    nextRunAt = nextAfterRun(broadcast.recurringCron!, broadcast.nextRunAt);
  } else if (broadcast.scheduleType === "trigger") {
    status = "armed";
    nextRunAt = null;
  } else {
    status = "completed";
    nextRunAt = null;
  }

  await prisma.broadcast.update({
    where: { id: broadcast.id },
    data: {
      status,
      totalSent: { increment: sent },
      lastRunAt: new Date(),
      nextRunAt,
    },
  });
}

// ─── Триггерные рассылки ──────────────────────────────────────────────────────

/**
 * Отправляет все рассылки, привязанные к событию.
 * По умолчанию сообщение уходит тому, кто вызвал событие; если у рассылки
 * выбрана группа-получатель — уходит в группу.
 * Никогда не бросает исключение: триггер не должен ломать основной сценарий.
 */
export async function fireTrigger(
  trigger: TriggerType,
  target: { telegramId: string; firstName?: string | null }
): Promise<void> {
  try {
    const broadcasts = await prisma.broadcast.findMany({
      where: {
        scheduleType: "trigger",
        triggerType: trigger,
        status: { notIn: ["paused", "draft"] },
      },
    });
    if (broadcasts.length === 0) return;

    for (const b of broadcasts) {
      const toGroup = b.recipientType === "group" && !!b.groupChatId;
      const chatId = toGroup ? b.groupChatId : target.telegramId;
      if (!chatId) continue;

      const keyboards = await keyboardsFor(b);
      const result = await sendTelegramMessage(chatId, b.message, b.botId, b.videoNoteId, parseImages(b.images), toGroup ? keyboards.group : keyboards.direct);

      await prisma.broadcastLog.create({
        data: {
          broadcastId: b.id,
          telegramId: chatId,
          firstName: toGroup ? "Группа" : target.firstName ?? undefined,
          status: result.ok ? "sent" : "failed",
          error: result.ok ? undefined : result.error,
        },
      });

      await prisma.broadcast.update({
        where: { id: b.id },
        data: {
          status: "armed",
          lastRunAt: new Date(),
          ...(result.ok ? { totalSent: { increment: 1 } } : {}),
        },
      });
    }
  } catch (e) {
    console.error(`[trigger ${trigger}] ${(e as Error).message}`);
  }
}

// ─── Расписание ───────────────────────────────────────────────────────────────

// Часы/минуты в cron-строках и scheduledAt задаются в МСК, в БД всё лежит в UTC.
// Преобразования — в lib/msk.ts, они не зависят от таймзоны процесса.

/** "09.30" → [9, 30] */
function parseHm(s: string | undefined): [number, number] {
  const [h, m] = (s || "09.00").split(".");
  return [num(h, 9), num(m, 0)];
}

/**
 * Вычисляет следующее время запуска по cron-подобной строке.
 * Часы/минуты в строке — МСК, результат — UTC Date для хранения в БД.
 * Поддерживает: "daily:HH.MM", "weekly:dow:HH.MM", "monthly:DD:HH.MM", "interval:minutes"
 */
export function getNextRun(cron: string, from: Date = new Date()): Date {
  const parts = cron.split(":");
  const p = mskParts(from);

  if (parts[0] === "interval") {
    const minutes = Math.max(1, num(parts[1], 60));
    return new Date(from.getTime() + minutes * 60_000);
  }

  if (parts[0] === "daily") {
    const [h, m] = parseHm(parts[1]);
    const today = mskToUtc(p.year, p.month, p.day, h, m);
    return today > from ? today : mskToUtc(p.year, p.month, p.day + 1, h, m);
  }

  if (parts[0] === "weekly") {
    const dow = ((num(parts[1], 1) % 7) + 7) % 7; // Вс = 0 и не подменяется на понедельник
    const [h, m] = parseHm(parts[2]);
    const diff = (dow - p.dow + 7) % 7; // сегодня — это 0, а не «через неделю»
    const candidate = mskToUtc(p.year, p.month, p.day + diff, h, m);
    return candidate > from ? candidate : mskToUtc(p.year, p.month, p.day + diff + 7, h, m);
  }

  if (parts[0] === "monthly") {
    const day = Math.min(28, Math.max(1, num(parts[1], 1)));
    const [h, m] = parseHm(parts[2]);
    const thisMonth = mskToUtc(p.year, p.month, day, h, m);
    return thisMonth > from ? thisMonth : mskToUtc(p.year, p.month + 1, day, h, m);
  }

  return new Date(from.getTime() + 3600_000);
}

/**
 * Следующий запуск после выполнения. Отсчитывается от планового слота, а не от
 * фактического времени отправки — иначе ежедневная рассылка каждый раз уезжает
 * на длительность самой отправки. Пропущенные слоты (бот лежал) пролистываются.
 */
function nextAfterRun(cron: string, previous: Date | null): Date {
  const now = Date.now();
  // Слишком старый якорь (бот долго лежал) не пролистываем по одному — берём "сейчас"
  const base = previous && previous.getTime() > now - 24 * 3600_000 ? previous : new Date();

  let next = getNextRun(cron, base);
  for (let i = 0; next.getTime() <= now && i < 1000; i++) {
    next = getNextRun(cron, next);
  }
  return next;
}

// ─── Планировщик ──────────────────────────────────────────────────────────────

/** Защита от наложения тиков: длинная рассылка не должна запускаться повторно */
let schedulerBusy = false;

/**
 * Возвращает в работу рассылки, зависшие в статусе "running"
 * (процесс упал или был перезапущен во время отправки).
 * Разовые не перезапускаем автоматически — часть получателей уже могла получить
 * сообщение; они уходят в черновики, чтобы админ решил сам.
 */
export async function recoverStuckBroadcasts(): Promise<number> {
  const cutoff = new Date(Date.now() - STUCK_AFTER_MS);
  const stuck = await prisma.broadcast.findMany({
    where: {
      status: "running",
      OR: [{ lastRunAt: null }, { lastRunAt: { lt: cutoff } }],
    },
  });

  for (const b of stuck) {
    const isRecurring = b.scheduleType === "recurring" && b.recurringCron;
    await prisma.broadcast.update({
      where: { id: b.id },
      data: isRecurring
        ? { status: "scheduled", nextRunAt: nextAfterRun(b.recurringCron!, b.nextRunAt) }
        : b.scheduleType === "trigger"
          ? { status: "armed", nextRunAt: null }
          : { status: "draft", nextRunAt: null },
    });
    console.warn(`[broadcast] восстановлена зависшая рассылка "${b.name}" (${b.id})`);
  }

  return stuck.length;
}

/**
 * Запускает все рассылки, у которых nextRunAt <= now.
 */
export async function runScheduledBroadcasts(): Promise<void> {
  if (schedulerBusy) return;
  schedulerBusy = true;

  try {
    await recoverStuckBroadcasts();

    const due = await prisma.broadcast.findMany({
      where: { status: "scheduled", nextRunAt: { lte: new Date() } },
      select: { id: true },
    });

    for (const b of due) {
      // Занимаем рассылку атомарно — второй процесс получит count === 0 и пропустит её
      const claim = await prisma.broadcast.updateMany({
        where: { id: b.id, status: "scheduled" },
        data: { status: "running", lastRunAt: new Date() },
      });
      if (claim.count === 0) continue;

      await executeBroadcast(b.id, { claimed: true });
    }
  } finally {
    schedulerBusy = false;
  }
}
