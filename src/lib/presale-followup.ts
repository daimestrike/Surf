/**
 * Дожим брошенной воронки знакомства.
 *
 * Человек открыл бота, прошёл пару экранов и ушёл. `Lead.step` это фиксирует,
 * но дальше ничего не происходило. Теперь через N часов тишины бот один раз
 * мягко напоминает о себе и даёт кнопку «Продолжить» — она ведёт на тот же
 * экран, где человек остановился, а не на начало.
 *
 * Правила:
 *  - выключено по умолчанию — включает владелец в настройках бота;
 *  - одно напоминание на заявку, навсегда: отметка хранится в Task, как и у
 *    остальных автоматических сообщений (см. crm-automation.ts);
 *  - не пишем тем, кто дошёл до телефона или уже общается с менеджером.
 *
 * Отправка идёт через экземпляр Telegraf в процессе бота: нужна inline-кнопка,
 * а мост tg-send умеет только текст.
 */

import { prisma } from "./prisma";
import { loadPresaleSettings } from "./presale-settings";
import { loadScreens } from "./presale-content";
import { sanitizeTelegramHtml } from "./tg-html";

export const DEFAULT_FOLLOWUP_TEXT =
  `{имя}, вы начали знакомство с клубом «Квантум», но не дошли до конца — бывает.\n\n` +
  `Оставил всё на том месте, где вы остановились: можно продолжить одной кнопкой, займёт пару минут.`;

export const FOLLOWUP_BUTTON = "Продолжить →";
export const MIN_FOLLOWUP_HOURS = 1;
export const MAX_FOLLOWUP_HOURS = 24 * 14;

const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Подставляет имя; пустой шаблон — стандартный текст */
export function renderFollowup(template: string, firstName: string): string {
  const base = template.trim() || DEFAULT_FOLLOWUP_TEXT;
  return sanitizeTelegramHtml(base.replace(/\{имя\}/gi, esc(firstName.trim() || "Здравствуйте")));
}

export interface FollowupSender {
  (botId: string, chatId: string, text: string, button: { text: string; callback_data: string }): Promise<{ messageId?: number; ok: boolean; error?: string }>;
}

/**
 * Один проход: кому пора напомнить — напоминаем. Идемпотентно: повторный
 * запуск ничего не шлёт второй раз.
 */
export async function sendPresaleFollowups(send: FollowupSender, now = new Date()): Promise<number> {
  const enabled = await prisma.presaleSettings.findMany({ where: { followupEnabled: true } });
  let sent = 0;

  for (const s of enabled) {
    const settings = await loadPresaleSettings(s.botId);
    const hours = Math.min(MAX_FOLLOWUP_HOURS, Math.max(MIN_FOLLOWUP_HOURS, settings.followupHours));
    const before = new Date(now.getTime() - hours * 3_600_000);

    const leads = await prisma.lead.findMany({
      where: {
        botId: s.botId,
        status: "new",
        step: { not: null },
        // До телефона не дошёл — иначе с ним уже работает менеджер
        invitedAt: null, phone: null,
        updatedAt: { lte: before },
        // Напоминание один раз на заявку
        tasks: { none: { kind: "presale_followup" } },
      },
      take: 50,
    });
    if (leads.length === 0) continue;

    const screens = await loadScreens(s.botId);

    for (const lead of leads) {
      // Продолжаем с того же экрана. Блок могли удалить — тогда с первого
      const screen = screens.find(x => x.key === lead.step) ?? screens[0];
      if (!screen || screen.kind === "done") continue;

      const text = renderFollowup(settings.followupText, lead.firstName);
      const r = await send(s.botId, lead.telegramId, text, { text: FOLLOWUP_BUTTON, callback_data: `ps:go:${screen.id}` });

      // Отметка ставится и при отказе Telegram (заблокировал бота): второй раз
      // ломиться незачем, а менеджер в карточке увидит, что попытка была
      await prisma.task.create({
        data: {
          leadId: lead.id, kind: "presale_followup", forWhom: "resident",
          title: `Дожим воронки: экран «${screen.title}»`,
          message: r.ok ? `followup:${lead.id}` : `followup:${lead.id}:failed:${r.error ?? ""}`.slice(0, 500),
          dueAt: now, sentAt: r.ok ? now : null, doneAt: now,
        },
      });

      // Само напоминание — часть сценария: при следующем переходе его уберут
      // вместе с остальными, если включено «удалять предыдущий блок»
      if (r.ok && r.messageId) {
        const where = { botId_chatId: { botId: s.botId, chatId: lead.telegramId } };
        const state = await prisma.presaleChatState.findUnique({ where });
        let ids: number[] = [];
        try { const p: unknown = JSON.parse(state?.messageIds ?? "[]"); if (Array.isArray(p)) ids = p.filter((n): n is number => Number.isSafeInteger(n)); } catch {}
        ids.push(r.messageId);
        await prisma.presaleChatState.upsert({ where, create: { ...where.botId_chatId, messageIds: JSON.stringify(ids) }, update: { messageIds: JSON.stringify(ids) } });
      }

      if (r.ok) sent++;
      else console.error(`[followup] ${lead.firstName} (${lead.telegramId}): ${r.error}`);
    }
  }
  return sent;
}

// ─── Тёплое ожидание после заявки ────────────────────────────────────────────

/**
 * Человек оставил телефон — и ждёт. Между «заявка принята» и звонком менеджера
 * может пройти полдня, и за это время интерес остывает. Через N часов, если
 * заявка всё ещё «новая» (менеджер её не трогал), бот один раз пишет сам и
 * показывает несколько резидентов из блока «Люди» — тех же, что в воронке.
 */

export const DEFAULT_WAITING_TEXT =
  `{имя}, ваша заявка у менеджера — он свяжется с вами в ближайшее время.\n\n` +
  `Пока ждёте — покажу нескольких резидентов клуба «Квантум». Это люди, с которыми вы сможете познакомиться на встрече.`;

export const WAITING_PEOPLE_LIMIT = 3;

export interface WaitingPerson {
  photoUrl: string | null;
  /** Готовая подпись в Telegram-HTML */
  caption: string;
}

export interface WaitingSender {
  (botId: string, chatId: string, text: string, people: WaitingPerson[]): Promise<{ ok: boolean; error?: string }>;
}

/** Карточка резидента — тот же формат, что в блоке «Люди» воронки */
export function personCaption(p: { name: string; field: string; role: string; scale: string; competence: string; useful: string }): string {
  const head = [p.field, p.role].filter(Boolean).join(" · ");
  const lines = [`<b>${esc(p.name)}</b>`];
  if (head) lines.push(esc(head));
  if (p.scale) lines.push(`Масштаб: ${esc(p.scale)}`);
  if (p.competence) lines.push(`Сильная сторона: ${esc(p.competence)}`);
  if (p.useful) lines.push(`Чем полезен: ${esc(p.useful)}`);
  return lines.join("\n");
}

export async function sendPresaleWaiting(send: WaitingSender, now = new Date()): Promise<number> {
  const enabled = await prisma.presaleSettings.findMany({ where: { waitingEnabled: true } });
  let sent = 0;

  for (const s of enabled) {
    const settings = await loadPresaleSettings(s.botId);
    const hours = Math.min(MAX_FOLLOWUP_HOURS, Math.max(MIN_FOLLOWUP_HOURS, settings.waitingHours));
    const before = new Date(now.getTime() - hours * 3_600_000);

    const leads = await prisma.lead.findMany({
      where: {
        botId: s.botId,
        // «Новая» — менеджер ещё не брал в работу. Любое движение по воронке
        // (contacted и дальше) означает, что с человеком уже говорят
        status: "new",
        phone: { not: null },
        updatedAt: { lte: before },
        tasks: { none: { kind: "presale_waiting" } },
      },
      take: 50,
    });
    if (leads.length === 0) continue;

    const people: WaitingPerson[] = settings.waitingShowPeople
      ? (await prisma.presalePerson.findMany({ where: { botId: s.botId, isActive: true }, orderBy: [{ order: "asc" }, { createdAt: "asc" }], take: WAITING_PEOPLE_LIMIT }))
          .map(p => ({ photoUrl: p.photoUrl, caption: personCaption(p) }))
      : [];

    for (const lead of leads) {
      const text = sanitizeTelegramHtml((settings.waitingText.trim() || DEFAULT_WAITING_TEXT).replace(/\{имя\}/gi, esc(lead.firstName.trim() || "Здравствуйте")));
      const r = await send(s.botId, lead.telegramId, text, people);
      await prisma.task.create({
        data: {
          leadId: lead.id, kind: "presale_waiting", forWhom: "resident",
          title: "Тёплое ожидание: написали, пока менеджер не связался",
          message: r.ok ? `waiting:${lead.id}` : `waiting:${lead.id}:failed:${r.error ?? ""}`.slice(0, 500),
          dueAt: now, sentAt: r.ok ? now : null, doneAt: now,
        },
      });
      if (r.ok) sent++;
      else console.error(`[waiting] ${lead.firstName} (${lead.telegramId}): ${r.error}`);
    }
  }
  return sent;
}
