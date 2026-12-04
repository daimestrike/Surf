import { sendActionVideo } from "../lib/video-notes";
import { Telegraf, Markup, Context } from "telegraf";
import type { InlineKeyboardButton } from "telegraf/types";
import { Agent } from "https";
import { prisma } from "../lib/prisma";
import { processUserMessage, askAI } from "../lib/ai";
import { buildBotContext, buildEventsDigest, loadDialogHistory, saveMessage } from "../lib/bot-context";
import { fireTrigger } from "../lib/broadcast-engine";
import { formatMsk } from "../lib/msk";
import { wantsHuman } from "../lib/escalation";
import { buildMainMenu, menuMatchSync, primeMenuCache, type MenuKey } from "../lib/bot-menu";
import { isHttpUrl } from "../lib/user-input";
import { seatsLabel, seatsLeft, priceLabel } from "../lib/event-input";
import { seatsInclude, takenSeats } from "../lib/seats";
import { registerForEvent, RegistrationError, type EventRegistrationResult } from "../lib/event-registration";
import { loadBotAISettings } from "../lib/bot-ai-settings";
import { photoSource } from "../lib/uploads";
import { downloadTelegramFile } from "../lib/tg-download";
import { isBotManager } from "../lib/notify-manager";
import { handleStartCode, handleSharedPhone, handleKnownUsername, upsertJoinRequest, phoneKeyboard, saveKnownPhone, type BindResult, type DuplicateCard } from "./onboarding";
import { approveJoinRequest, rejectJoinRequest, admitGuest, START_BUTTON_DATA } from "../lib/join-requests";
import { proposeMatches } from "../lib/coffee";
import { searchResidents } from "../lib/resident-search";
import { startAction, type MenuAction } from "../lib/broadcast-buttons";
import { formatUntil } from "../lib/membership";
import type { BotRuntime } from "./types";
import { registerSurveys } from "./surveys";
import { createGuestMode } from "./guest-events";

/**
 * Всё, что бот умеет для резидентов клуба: мероприятия, база знаний,
 * Квантум Кофе, фотоальбомы, диалог с менеджером и приём чеков.
 *
 * Подключается боту, у которого включён модуль «Клуб». Своего экземпляра
 * Telegraf здесь нет — он приходит снаружи, поэтому в одном процессе может
 * работать сколько угодно ботов.
 */
export function registerClub(rt: BotRuntime) {
  const { bot, cfg, notifyManager } = rt;



  /** Отправляет уведомление менеджеру о запросе Квантум Кофе */
  async function notifyManagerCoffee(ctx: Context, user: BotCtx["dbUser"]) {
    const notifyText =
      `☕ <b>Запрос Квантум Кофе</b>\n\n` +
      `👤 <b>${esc(userName(user))}</b>\n` +
      `${ctx.from?.username ? `📎 @${esc(ctx.from.username)}\n` : ""}` +
      `🆔 TG ID: <code>${user.telegramId}</code>\n\n` +
      `Резидент хочет участвовать в нетворкинге — свяжитесь с ним!`;

    // Сохраняем в диалог чтобы менеджер видел в панели
    const dialogMessage = `☕ Запрос Квантум Кофе — резидент хочет пару для нетворкинга`;
    const { dialogId } = await loadDialogHistory(user.id);
    await saveMessage({
      userId: user.id,
      dialogId,
      text: dialogMessage,
      fromBot: false,
      needsManager: true,
    });

    await notifyManager(notifyText);
  }

  // ─── Типы ─────────────────────────────────────────────────────────────────────

  interface BotCtx extends Context {
    dbUser: {
      id: string; firstName: string; lastName: string | null;
      // В боте ID всегда есть: без него человек до обработчиков не доходит
      telegramId: string; status: string; source: string;
      /** Стадия воронки: «left» — вышел из клуба */
      stage: string;
      // Сотрудник клуба: бот у него тот же, но резидентские механики (кофе) — нет
      isStaff: boolean;
      awaitingProofEventId: string | null;
    };
  }

  /** Имя резидента для уведомления менеджеру */
  const userName = (u: BotCtx["dbUser"]) => `${u.firstName}${u.lastName ? " " + u.lastName : ""}`;

  const isGroup = (ctx: Context) =>
    ctx.chat?.type === "group" || ctx.chat?.type === "supergroup" || ctx.chat?.type === "channel";

  const isPrivate = (ctx: Context) => ctx.chat?.type === "private";

  // ─── Главное меню ─────────────────────────────────────────────────────────────

  /**
   * Клавиатура собирается из настроек (раздел «Кнопки бота» в панели):
   * названия, порядок и видимость задаёт админ.
   */
  const mainMenu = () => buildMainMenu(cfg.id);

  function registrationReply(result: EventRegistrationResult) {
    const { event, registration, changed } = result;
    const confirmed = registration.status === "paid";
    const hasPayment = !event.isFree && (isHttpUrl(event.paymentLink) || !!event.paymentImage);
    const buttons: InlineKeyboardButton[][] = [];
    let text: string;
    if (confirmed) {
      text = `✅ <b>${changed ? "Вы записаны" : "Вы уже записаны"}</b>\n\n📌 ${esc(event.title)}\n\n` +
        (event.isFree ? "Участие бесплатное — платить ничего не нужно. До встречи!" : "Участие подтверждено. Повторная оплата не нужна.");
      if (isHttpUrl(event.calendarLink)) buttons.push([Markup.button.url("📅 Google Calendar", event.calendarLink!)]);
    } else if (hasPayment) {
      text = `📝 <b>${changed ? "Заявка создана" : "Ваша заявка ожидает подтверждения"}</b>\n\n📌 ${esc(event.title)}\n\n` +
        "Оплатите участие и отправьте чек. Если уже оплатили — повторно платить не нужно.";
      if (isHttpUrl(event.paymentLink)) buttons.push([Markup.button.url("💳 Оплатить", event.paymentLink!)]);
      if (event.paymentImage) buttons.push([Markup.button.callback("💳 Реквизиты для оплаты", `pay:${event.id}`)]);
      buttons.push([Markup.button.callback("📎 Отправить чек", `proof:${event.id}`)]);
    } else {
      text = `📝 <b>${changed ? "Заявка отправлена" : "Ваша заявка ожидает подтверждения"}</b>\n\n📌 ${esc(event.title)}\n\nМенеджер подтвердит участие и свяжется с вами.`;
    }
    buttons.push([Markup.button.callback("⬅️ К списку", "events:root")]);
    return { text, buttons, needsManager: !confirmed && !hasPayment };
  }

  async function notifyRegistration(user: BotCtx["dbUser"], result: EventRegistrationResult) {
    if (!result.changed) return;
    await fireTrigger("on_registration", { telegramId: user.telegramId, firstName: user.firstName });
    const { event, registration } = result;
    const hasPayment = !event.isFree && (isHttpUrl(event.paymentLink) || !!event.paymentImage);
    if (registration.status !== "paid" && hasPayment) return;
    await notifyManager(
      `${registration.status === "paid" ? "✅ Запись на бесплатное мероприятие" : "📝 Заявка на участие"}\n\n` +
      `👤 <b>${esc(userName(user))}</b>\n🆔 TG: <code>${user.telegramId}</code>\n` +
      `📌 <b>${esc(event.title)}</b>\n\n` +
      (registration.status === "paid" ? "Резидент уже в списке участников." : "Подтвердите участие в панели.")
    );
  }

  /** Триггер кнопки по её роли, а не по подписи — иначе переименование ломает обработчик */
  const menuTrigger = (key: MenuKey) =>
    (value: string): RegExpExecArray | null =>
      menuMatchSync(cfg.id, key, value) ? ([value] as unknown as RegExpExecArray) : null;

  // ─── Утилиты ──────────────────────────────────────────────────────────────────

  async function findOrNull(telegramId: string) {
    return prisma.user.findUnique({ where: { telegramId } });
  }

  /**
   * Незнакомец в личке. Пытаемся опознать его сами, а не отфутболивать
   * сообщением «пришлите свой ID администратору», как было раньше.
   */
  /**
   * Один человек — две карточки: по одной он уже в боте, вторую нашли по
   * ссылке, нику или телефону. Сами не склеиваем, говорим менеджеру —
   * один раз на пару, а не на каждое нажатие кнопки
   */
  const reportedDuplicates = new Set<string>();
  async function reportDuplicate(from: NonNullable<Context["from"]>, ownerName: string, dup: DuplicateCard, how: string) {
    const key = `${from.id}:${dup.id}`;
    if (reportedDuplicates.has(key)) return;
    reportedDuplicates.add(key);
    await notifyManager(
      `⚠️ <b>Похоже на дубль карточки</b>\n\n` +
      `👤 <b>${esc(ownerName)}</b>${from.username ? ` @${esc(from.username)}` : ""} уже пользуется ботом (TG <code>${from.id}</code>), ` +
      `а ${how} нашлась ещё одна карточка: <b>${esc(`${dup.firstName} ${dup.lastName ?? ""}`.trim())}</b>.\n\n` +
      `Объедините их в панели: Резиденты → «Возможные дубли».`
    );
  }

  /** Гостевой режим: незнакомец видит открытые мероприятия и записывается гостем */
  const guest = createGuestMode(rt);

  async function welcomeStranger(ctx: Context) {
    const from = ctx.from!;

    // Telegram уже у другой карточки (успели привязать параллельно) — человек
    // в клубе: здороваемся, а менеджеру — про вторую карточку
    const greetDuplicate = async (r: BindResult, how: string) => {
      await ctx.reply(`Здравствуйте, ${r.firstName}! 👋\n\nВы в «Квантум». Я умный ассистент — просто напишите, что вас интересует.`, await mainMenu());
      if (r.duplicate) await reportDuplicate(from, r.firstName ?? "", r.duplicate, how);
    };

    const greetBound = async (firstName: string | undefined, how: string) => {
      await ctx.reply(
        `Здравствуйте, ${firstName}! 👋\n\nВы в «Квантум». Я умный ассистент — просто напишите, что вас интересует.`,
        { parse_mode: "Markdown", ...(await mainMenu()) }
      );
      await notifyManager(
        `✅ <b>Резидент подтвердил себя</b>\n\n` +
        `👤 <b>${esc(firstName ?? "")}</b>${from.username ? ` @${esc(from.username)}` : ""}\n` +
        `🆔 TG: <code>${from.id}</code>\n\nКарточка заполнена автоматически (${how}).`
      );
    };

    // 1. Пришёл по ссылке-приглашению
    const payload = startPayload(ctx);
    if (payload) {
      const result = await handleStartCode(from, payload, cfg.joinCode);

      if (result.kind === "bound") {
        await greetBound(result.firstName, "по ссылке-приглашению");
        return;
      }
      if (result.kind === "duplicate") { await greetDuplicate(result, "по ссылке-приглашению"); return; }

      if (result.kind === "need_phone") {
        // Общая ссылка: но если @username уже есть в списке клуба — телефон не нужен
        const known = await handleKnownUsername(from);
        if (known.kind === "bound") { await greetBound(known.firstName, "по @username из списка клуба"); return; }
        if (known.kind === "duplicate") { await greetDuplicate(known, "по @username"); return; }
        await ctx.reply(
          "Здравствуйте! 👋\n\nЧтобы найти вас в списке резидентов, поделитесь номером телефона — " +
          "он нужен только для сверки со списком клуба.",
          phoneKeyboard
        );
        return;
      }
    }

    // 2. Менеджер завёл карточку из таблицы с @username — узнаём человека по нему
    const known = await handleKnownUsername(from);
    if (known.kind === "bound") {
      await greetBound(known.firstName, "по @username из списка клуба");
      return;
    }
    if (known.kind === "duplicate") { await greetDuplicate(known, "по @username"); return; }

    // 3. Кода нет — попросим номер: вдруг человек уже есть в списке
    await ctx.reply(
      "Здравствуйте! 👋\n\nЭтот бот — для резидентов «Квантум».\n\n" +
      "Поделитесь номером телефона, и я проверю вас по списку. " +
      "Если вас в нём нет, заявку посмотрит менеджер.",
      phoneKeyboard
    );
    // Не резидент — всё равно может прийти гостем на открытые мероприятия
    await guest.offer(ctx);

    const request = await upsertJoinRequest(from);
    if (request.status === "new") await notifyJoinRequest(from);
  }

  /** Уведомляем менеджера о заявке — но не на каждое сообщение подряд */
  const notifiedRequests = new Set<string>();
  async function notifyJoinRequest(from: NonNullable<Context["from"]>, phone?: string) {
    const key = String(from.id);
    if (notifiedRequests.has(key)) return;
    notifiedRequests.add(key);

    const name = `${from.first_name}${from.last_name ? " " + from.last_name : ""}`;
    const request = await prisma.joinRequest.findUnique({ where: { telegramId: key } });

    await notifyManager(
      `🙋 <b>Заявка на доступ</b>\n\n` +
      `👤 <b>${esc(name)}</b>${from.username ? ` @${esc(from.username)}` : ""}\n` +
      `🆔 TG: <code>${from.id}</code>` +
      (phone ? `\n📱 <code>${esc(phone)}</code>` : ""),
      undefined,
      // Решение принимается прямо здесь: раньше менеджеру приходилось идти
      // в панель, и заявка ждала, пока он окажется за компьютером
      request
        ? {
            inline_keyboard: [[
              { text: "✅ Впустить", callback_data: `jr:ok:${request.id}` },
              { text: "✖️ Отклонить", callback_data: `jr:no:${request.id}` },
            ]],
          }
        : undefined
    );
  }

  /** Код из «/start КОД»: Telegram кладёт его прямо в текст сообщения */
  function startPayload(ctx: Context): string | null {
    const text = (ctx.message as { text?: string } | undefined)?.text ?? "";
    const m = /^\/start\s+(\S+)/.exec(text);
    return m ? m[1] : null;
  }

  /**
   * Номер телефона от резидента. Приходит и до входа в клуб (тогда ищем карточку),
   * и после — тогда просто дополняем профиль.
   */
  bot.on("contact", async (ctx) => {
    if (!isPrivate(ctx) || !ctx.from) return;
    const contact = ctx.message.contact;

    // Чужой контакт пересылать нельзя: так можно было бы занять чужую карточку
    if (String(contact.user_id ?? "") !== String(ctx.from.id)) {
      await ctx.reply("Пожалуйста, отправьте свой номер кнопкой «Поделиться номером».", phoneKeyboard);
      return;
    }

    // Этот обработчик стоит раньше общей проверки доступа, поэтому ctx.dbUser
    // здесь всегда пуст. Раньше на него и полагались — и человек, уже
    // привязанный к карточке, шёл «искать себя по телефону», находил свою
    // вторую карточку из таблицы, и бот падал на уникальном Telegram ID
    const existing = await findOrNull(String(ctx.from.id));
    if (existing?.status === "blocked") {
      await ctx.reply("⛔ Ваш доступ заблокирован. Обратитесь к администратору.");
      return;
    }
    // Незнакомец записывается гостем на открытое мероприятие и делится номером для записи
    if (!existing && await guest.contact(ctx, contact.phone_number)) return;
    if (existing) {
      const { duplicate } = await saveKnownPhone(existing.id, contact.phone_number);
      await ctx.reply("Спасибо, номер сохранён 👌", await mainMenu());
      if (duplicate) await reportDuplicate(ctx.from, existing.firstName, duplicate, `по телефону <code>${esc(contact.phone_number)}</code>`);
      return;
    }

    const result = await handleSharedPhone(ctx.from, contact.phone_number);

    if (result.kind === "duplicate") {
      await ctx.reply(`Нашёл вас, ${result.firstName}! 👋`, await mainMenu());
      if (result.duplicate) await reportDuplicate(ctx.from, result.firstName ?? "", result.duplicate, `по телефону <code>${esc(contact.phone_number)}</code>`);
      return;
    }

    if (result.kind === "bound") {
      await ctx.reply(
        `Нашёл вас в списке, ${result.firstName}! 👋\n\nДобро пожаловать в «Квантум».`,
        { parse_mode: "Markdown", ...(await mainMenu()) }
      );
      await notifyManager(
        `✅ <b>Резидент опознан по телефону</b>\n\n` +
        `👤 <b>${esc(result.firstName ?? "")}</b>\n` +
        `📱 <code>${esc(contact.phone_number)}</code>\n` +
        `🆔 TG: <code>${ctx.from.id}</code>`
      );
      return;
    }

    await ctx.reply(
      "Вашего номера нет в списке резидентов. Заявку я передал менеджеру — он свяжется с вами.",
      Markup.removeKeyboard()
    );
    await notifyJoinRequest(ctx.from, contact.phone_number);
  });

  /** Записываем/обновляем участника группы.
   *  Вызывается при ЛЮБОЙ активности — сообщение, реакция, команда, вступление.
   *  Так постепенно собирается полная база участников группы.
   */
  async function upsertGroupMember(chatId: string, from: NonNullable<Context["from"]>) {
    if (from.is_bot) return;
    const telegramId = String(from.id);
    const user = await findOrNull(telegramId);

    await prisma.groupMember.upsert({
      where: { chatId_telegramId: { chatId, telegramId } },
      update: {
        username: from.username,
        firstName: from.first_name,
        lastName: from.last_name,
        // Не понижаем статус если уже admin/creator
        userId: user?.id,
        seenAt: new Date(),
      },
      create: {
        chatId, telegramId,
        username: from.username,
        firstName: from.first_name,
        lastName: from.last_name || null,
        isBot: from.is_bot,
        status: "member",
        userId: user?.id,
      },
    });
  }

  /** Проверяем дубли по имени/username */
  async function detectDuplicates(telegramId: string, firstName: string, lastName?: string, username?: string) {
    const candidates = await prisma.user.findMany({
      where: {
        telegramId: { not: telegramId },
        OR: [
          username ? { username } : {},
          { firstName, lastName: lastName || null },
        ].filter(o => Object.keys(o).length > 0),
      },
    });
    return candidates;
  }

  // ─── Решение по заявке кнопкой в Telegram ─────────────────────────────────────

  /**
   * Кнопки «Впустить» и «Отклонить» под уведомлением о заявке.
   *
   * Стоят выше клубной авторизации намеренно: тот middleware пропускает дальше
   * только людей из списка резидентов, а менеджер в нём может и не значиться —
   * тогда его же нажатие было бы принято за обращение постороннего.
   *
   * Саму заявку закрывает общая с панелью функция: разъехавшиеся копии этой
   * логики стоили бы человеку либо второй карточки, либо входа в клуб.
   */
  bot.action(/^jr:(ok|no|skip):(.+)$/, async (ctx) => {
    const decision = ctx.match[1];
    const requestId = ctx.match[2];

    // Кнопка живёт в личной переписке менеджера, но проверяем всё равно:
    // callback_data легко подделать, а ценой ошибки будет чужой доступ в клуб
    if (!await isBotManager(cfg.id, ctx.from?.id)) {
      try { await ctx.answerCbQuery("Это решение принимает менеджер"); } catch { /* не беда */ }
      return;
    }

    const request = await prisma.joinRequest.findUnique({ where: { id: requestId } });
    if (!request) {
      try { await ctx.answerCbQuery("Заявка не найдена"); } catch { /* не беда */ }
      return;
    }

    // Заявку уже закрыли — в панели или второй кнопкой. Показываем чем кончилось
    if (request.status !== "new") {
      try { await ctx.answerCbQuery(request.status === "approved" ? "Уже впустили" : "Уже отклонили"); } catch { /* не беда */ }
      await finish(ctx, request.status === "approved" ? "✅ Впустили" : "✖️ Отклонили");
      return;
    }

    // «Не сейчас» про человека из чата: заявку убираем, а не отклоняем — если
    // он потом сам напишет боту, заявка придёт заново, как от любого другого
    if (decision === "skip") {
      await prisma.joinRequest.delete({ where: { id: requestId } }).catch(() => {});
      try { await ctx.answerCbQuery("Оставили как есть"); } catch { /* не беда */ }
      await finish(ctx, "Не принимаем — остаётся участником чата");
      return;
    }

    if (decision === "no") {
      const res = await rejectJoinRequest(requestId);
      try { await ctx.answerCbQuery(res.ok ? "Отклонили" : res.error ?? "Не вышло"); } catch { /* не беда */ }
      if (res.ok) await finish(ctx, "✖️ Отклонили");
      return;
    }

    // Пишет человеку этот же бот: кнопку «Запустить» должен поймать именно он
    const res = await approveJoinRequest(requestId, { botId: cfg.id });
    try { await ctx.answerCbQuery(res.ok ? "Впустили" : res.error ?? "Не вышло"); } catch { /* не беда */ }
    if (!res.ok) return;

    const note = res.alreadyExisted
      ? "✅ Уже был резидентом — заявка закрыта"
      : res.matchedCard
        ? "✅ Впустили — заполнили заведённую карточку"
        : "✅ Впустили — карточка резидента создана";
    await finish(ctx, note + (res.notified === false ? `\n⚠️ Сообщение человеку не дошло: ${esc(res.notifyError ?? "")}` : ""));
  });

  // «Впустить в клуб» под сообщением гостя открытого мероприятия
  bot.action(/^jg:(\d+)$/, async (ctx) => {
    if (!await isBotManager(cfg.id, ctx.from?.id)) {
      try { await ctx.answerCbQuery("Это решение принимает менеджер"); } catch { /* не беда */ }
      return;
    }
    const res = await admitGuest(ctx.match[1], { botId: cfg.id });
    try { await ctx.answerCbQuery(res.ok ? "Впустили" : res.error ?? "Не вышло"); } catch { /* не беда */ }
    if (!res.ok) return;
    const note = res.alreadyExisted
      ? "✅ Уже резидент"
      : res.matchedCard
        ? "✅ Впустили в клуб — заполнили заведённую карточку"
        : "✅ Впустили в клуб — карточка резидента создана";
    await finish(ctx, note + (res.notified === false ? `\n⚠️ Сообщение человеку не дошло: ${esc(res.notifyError ?? "")}` : ""));
  });

  /**
   * Дописывает итог к уведомлению и убирает кнопки: иначе менеджер видит
   * заявку нерешённой и жмёт второй раз.
   */
  async function finish(ctx: Context, note: string) {
    const message = ctx.callbackQuery?.message;
    const before = message && "text" in message ? message.text : "";
    try {
      await ctx.editMessageText(`${esc(before ?? "")}\n\n${note}`, { parse_mode: "HTML" });
    } catch {
      // Сообщение слишком старое для правки — итог отправим отдельно
      try { await ctx.reply(note); } catch { /* и это не вышло — решение всё равно принято */ }
    }
  }

  // ─── AUTH Middleware (только для приватных чатов) ──────────────────────────────

  bot.use(async (ctx, next) => {
    if (!ctx.from || ctx.from.is_bot) return next();

    // В группах — трекаем каждого кто как-либо активен (любой апдейт)
    if (isGroup(ctx) && ctx.chat) {
      const chatId = String(ctx.chat.id);
      // Трекаем отправителя
      await upsertGroupMember(chatId, ctx.from);
      // Трекаем пересланное сообщение (forward_origin)
      const msg = ctx.message as { forward_from?: NonNullable<Context["from"]> } | undefined;
      if (msg?.forward_from && !msg.forward_from.is_bot) {
        await upsertGroupMember(chatId, msg.forward_from);
      }
    }

    // Служебное событие лички — человек заблокировал бота или снова открыл его.
    // Это не сообщение: отвечать на него нельзя (после блокировки Telegram
    // вернёт 403), а приветствие незнакомцу отправляло менеджеру «заявку на
    // доступ» от человека, который бота только что заблокировал
    if (isPrivate(ctx) && ctx.updateType === "my_chat_member") return next();

    if (isPrivate(ctx)) {
      const telegramId = String(ctx.from.id);
      const user = await findOrNull(telegramId);

      if (!user) {
        // Гость: открытые мероприятия, запись, вопросы менеджеру
        if (await guest.handle(ctx)) return;
        await welcomeStranger(ctx);
        return;
      }

      if (user.status === "blocked") {
        await ctx.reply("⛔ Ваш доступ заблокирован. Обратитесь к администратору.");
        return;
      }

      // Пользователя нашли по telegramId, значит он не пустой — сужаем тип
      (ctx as unknown as BotCtx).dbUser = { ...user, telegramId };
    }

    return next();
  });

  // Опросы — сразу после авторизации: кнопки опроса и ответы текстом должны
  // попадать в опрос раньше, чем в меню и ИИ-ассистента
  registerSurveys(rt);

  // ─── БОТ ДОБАВЛЕН В ГРУППУ ────────────────────────────────────────────────────

  bot.on("my_chat_member", async (ctx) => {
    const update = ctx.myChatMember;
    const chat = ctx.chat;
    if (!chat) return;

    const chatId = String(chat.id);
    const newStatus = update.new_chat_member.status;
    const isAdded = ["member", "administrator"].includes(newStatus);

    if (isAdded) {
      // Сохраняем группу в БД
      await prisma.telegramGroup.upsert({
        where: { chatId },
        update: {
          title: "title" in chat ? chat.title : "Группа",
          type: chat.type,
          isActive: true,
          updatedAt: new Date(),
        },
        create: {
          chatId,
          title: "title" in chat ? chat.title : "Группа",
          type: chat.type,
        },
      });

      // Список команд уходит в личку тому, кто добавил бота, а не в группу:
      // это служебная инструкция для менеджера, участникам группы её видеть незачем.
      // Бот не может написать первым, поэтому если человек его ещё не запускал —
      // сообщение просто не уйдёт, и это нормально: добавление уже сработало
      if (chat.type !== "channel" && update.from && !update.from.is_bot) {
        const title = "title" in chat ? chat.title : "группу";
        try {
          await ctx.telegram.sendMessage(
            update.from.id,
            `👋 Я добавлен в «${esc(title)}».\n\n` +
            `Буду вести список участников и помогать с мероприятиями клуба.\n\n` +
            `<b>Команды в группе:</b>\n` +
            `/events — ближайшие мероприятия\n` +
            `/members — резиденты клуба в этой группе\n` +
            `/scan — все участники которых я видел\n` +
            `/sync — синхронизировать администраторов\n` +
            `/addid [ID] [Имя] — добавить участника по TG ID\n` +
            `/add [TG ID] — добавить из группы в клуб\n` +
            `/who @username — найти резидента\n\n` +
            `<b>В личке со мной:</b>\n` +
            `/find [запрос] — подобрать резидентов по анкетам («кто в логистике»)\n\n` +
            `Участники появляются в базе, когда пишут сообщения. ` +
            `Сам в группу я ничего не пишу.`,
            { parse_mode: "HTML" }
          );
        } catch {
          // Личку закрыли или бот не запущен — в группу всё равно не пишем
        }
      }
    } else if (newStatus === "left" || newStatus === "kicked") {
      await prisma.telegramGroup.updateMany({
        where: { chatId },
        data: { isActive: false },
      });
    }
  });

  // ─── Новый участник в группе ───────────────────────────────────────────────────

  bot.on("new_chat_members", async (ctx) => {
    if (!ctx.chat) return;
    const chatId = String(ctx.chat.id);

    // Новичка только записываем — в группу бот ничего не пишет.
    //
    // Раньше на каждое вступление уходило сообщение в общий чат: резидента бот
    // приветствовал, а про остальных публиковал служебную подсказку «/add <ID>».
    // Инструкция предназначалась менеджеру, но читали её все участники, и заодно
    // в чат попадал числовой Telegram ID новичка — его Telegram намеренно нигде
    // не показывает. Человек всё так же появляется в списке участников группы
    // в панели, добавить его в клуб можно оттуда.
    for (const member of ctx.message.new_chat_members) {
      if (member.is_bot) continue;
      await upsertGroupMember(chatId, member);
      await notifyChatNewcomer(member, "title" in ctx.chat ? ctx.chat.title : "");
    }
  });

  /**
   * В чат клуба вошёл человек, которого нет среди резидентов, — менеджеру в
   * личку, с кнопкой «Принять в клуб». Пишем один раз на человека: заявка на
   * доступ уже есть — значит, менеджер про него знает. Решает менеджер: бот
   * сам никого не принимает и в группу ничего не пишет
   */
  async function notifyChatNewcomer(member: NonNullable<Context["from"]>, chatTitle: string) {
    const telegramId = String(member.id);
    if (await prisma.user.findUnique({ where: { telegramId }, select: { id: true } })) return;
    if (await prisma.joinRequest.findUnique({ where: { telegramId }, select: { id: true } })) return;
    const request = await upsertJoinRequest(member);
    const name = `${member.first_name}${member.last_name ? " " + member.last_name : ""}`;
    await notifyManager(
      `👋 <b>Новый человек в чате клуба</b>\n\n` +
      `👤 <b>${esc(name)}</b>${member.username ? ` @${esc(member.username)}` : ""}\n` +
      `🆔 TG: <code>${telegramId}</code>\n` +
      (chatTitle ? `💬 ${esc(chatTitle)}\n` : "") +
      `\nЕго нет среди резидентов. Принять в клуб?`,
      undefined,
      {
        inline_keyboard: [[
          { text: "✅ Принять в клуб", callback_data: `jr:ok:${request.id}` },
          { text: "Не сейчас", callback_data: `jr:skip:${request.id}` },
        ]],
      }
    );
  }

  // ─── Участник покинул группу ──────────────────────────────────────────────────

  bot.on("left_chat_member", async (ctx) => {
    if (!ctx.chat) return;
    const chatId = String(ctx.chat.id);
    const telegramId = String(ctx.message.left_chat_member.id);

    await prisma.groupMember.updateMany({
      where: { chatId, telegramId },
      data: { status: "left" },
    });
  });

  // ─── КОМАНДЫ В ГРУППАХ ────────────────────────────────────────────────────────

  /** /events — в группе показывает ближайшие мероприятия */
  bot.command("events", async (ctx) => {
    await sendActionVideo(ctx, cfg.id, "events");
    const events = await prisma.event.findMany({
      where: { isActive: true, showInBot: true, date: { gte: new Date() } },
      include: { category: true, ...seatsInclude },
      orderBy: { date: "asc" },
      take: 5,
    });

    if (!events.length) {
      await ctx.reply("Нет ближайших мероприятий.");
      return;
    }

    const text = events.map(ev => {
      const date = formatMsk(ev.date, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", year: undefined });
      return `📌 <b>${esc(ev.title)}</b> (${esc(ev.category.name)})\n📅 ${date} · ${seatsLabel(ev.maxParticipants, takenSeats(ev))}`;
    }).join("\n\n");

    await ctx.reply(`🗓 <b>Ближайшие мероприятия «Квантум»:</b>\n\n${text}\n\nЗапись — в личку боту: @${cfg.username}`, {
      parse_mode: "HTML",
    });
  });

  /** /members — кто из группы является резидентом клуба */
  bot.command("members", async (ctx) => {
    if (!ctx.chat) return;
    const chatId = String(ctx.chat.id);

    const groupMembers = await prisma.groupMember.findMany({
      where: { chatId, status: { not: "left" } },
    });

    const telegramIds = groupMembers.map(m => m.telegramId);
    const residents = await prisma.user.findMany({
      where: { telegramId: { in: telegramIds }, status: "active" },
    });

    const registeredIds = new Set(residents.map(r => r.telegramId));
    const seen = groupMembers.filter(m => !m.isBot);
    const unregistered = seen.filter(m => !registeredIds.has(m.telegramId));

    let text = `👥 *«Квантум» — участники группы:*\n\n`;
    text += `✅ *Резиденты клуба (${residents.length}):*\n`;
    text += residents.map(r => `· ${r.firstName} ${r.lastName || ""} ${r.username ? `@${r.username}` : ""}`).join("\n") || "—";

    if (unregistered.length > 0) {
      text += `\n\n⚠️ *Видел бот, но не в базе (${unregistered.length}):*\n`;
      text += unregistered.slice(0, 8).map(m =>
        `· ${m.firstName} ${m.lastName || ""} ${m.username ? `@${m.username}` : `ID: ${m.telegramId}`}`
      ).join("\n");
      if (unregistered.length > 8) text += `\n_...и ещё ${unregistered.length - 8}_`;
      text += `\n\n/scan — полный отчёт · /addid [ID] [Имя] — добавить`;
    }

    text += `\n\n_⚠️ Telegram не раскрывает всех участников группы — бот видит только тех кто написал хотя бы одно сообщение_`;

    await ctx.reply(text, { parse_mode: "Markdown" });
  });

  /** /sync — синхронизировать администраторов группы с базой */
  bot.command("sync", async (ctx) => {
    if (!ctx.chat) return;
    const chatId = String(ctx.chat.id);

    try {
      const admins = await ctx.telegram.getChatAdministrators(ctx.chat.id);
      let added = 0;
      let linked = 0;

      for (const member of admins) {
        if (member.user.is_bot) continue;

        const telegramId = String(member.user.id);
        await upsertGroupMember(chatId, member.user);

        const existing = await findOrNull(telegramId);
        if (!existing) {
          added++;
        } else {
          linked++;
        }

        await prisma.groupMember.updateMany({
          where: { chatId, telegramId },
          data: { status: member.status === "creator" ? "creator" : "admin" },
        });
      }

      await ctx.reply(
        `✅ *Синхронизация завершена*\n\n` +
        `👑 Администраторов обработано: ${admins.filter(a => !a.user.is_bot).length}\n` +
        `✅ Уже в базе клуба: ${linked}\n` +
        `➕ Новых для добавления: ${added}\n\n` +
        `Используйте /members для полного списка`,
        { parse_mode: "Markdown" }
      );
    } catch (err) {
      await ctx.reply("Не удалось получить список администраторов. Убедитесь что бот является администратором группы.");
    }
  });

  /** /adduser @username — добавить участника по username через Telegram API */
  bot.command("adduser", async (ctx) => {
    const args = ctx.message.text.split(" ").slice(1);
    const rawUsername = args[0]?.replace("@", "");
    const customName = args.slice(1).join(" ") || null;

    if (!rawUsername) {
      await ctx.reply(
        "Использование:\n" +
        "/adduser @username — добавить по username\n" +
        "/adduser @username Иван Попов — добавить с указанием имени\n\n" +
        "⚠️ Telegram раскрывает профиль только если у пользователя нет приватности на username."
      );
      return;
    }

    await ctx.sendChatAction("typing");

    // Проверяем в базе
    const inDb = await prisma.user.findFirst({
      where: { OR: [{ username: rawUsername }, { username: `@${rawUsername}` }] },
    });
    if (inDb) {
      await ctx.reply(`ℹ️ @${rawUsername} уже является резидентом: ${inDb.firstName} ${inDb.lastName || ""}`);
      return;
    }

    // Ищем в GroupMember
    const inGroup = await prisma.groupMember.findFirst({
      where: { username: rawUsername },
    });

    let telegramId: string | null = null;
    let firstName = customName?.split(" ")[0] || rawUsername;
    let lastName: string | null = customName?.split(" ").slice(1).join(" ") || null;

    if (inGroup) {
      telegramId = inGroup.telegramId;
      if (!customName) {
        firstName = inGroup.firstName;
        lastName = inGroup.lastName;
      }
    } else {
      // Пробуем через Telegram API
      try {
        const res = await ctx.telegram.getChat(`@${rawUsername}`);
        if ("first_name" in res) {
          telegramId = String(res.id);
          if (!customName) {
            firstName = res.first_name;
            lastName = "last_name" in res ? (res.last_name || null) : null;
          }
        }
      } catch {
        // username закрыт или не существует
      }
    }

    if (!telegramId) {
      await ctx.reply(
        `❌ Не удалось найти @${rawUsername}.\n\n` +
        `Возможные причины:\n` +
        `· Пользователь закрыл доступ к профилю\n` +
        `· Username изменён или не существует\n\n` +
        `💡 Попросите его написать боту — он получит свой числовой TG ID:\n` +
        `@${cfg.username} → сообщение → бот покажет ID\n\n` +
        `Затем: /addid [числовой ID] [Имя]`
      );
      return;
    }

    const newUser = await prisma.user.create({
      data: {
        telegramId, firstName, lastName,
        username: rawUsername, source: "bot_group", status: "active",
      },
    });

    // Привязываем GroupMember если есть
    await prisma.groupMember.updateMany({
      where: { username: rawUsername },
      data: { userId: newUser.id },
    });

    await ctx.reply(
      `✅ *${firstName} ${lastName || ""} добавлен как резидент!*\n` +
      `👤 @${rawUsername}\n` +
      `🆔 TG ID: ${telegramId}\n\n` +
      `Теперь он может использовать @${cfg.username}`,
      { parse_mode: "Markdown" }
    );
  });

  /** /scan — показать всех кого бот уже видел в группе (пишут сообщения) */
  bot.command("scan", async (ctx) => {
    if (!ctx.chat) return;
    const chatId = String(ctx.chat.id);

    const members = await prisma.groupMember.findMany({
      where: { chatId, status: { not: "left" } },
      orderBy: { seenAt: "desc" },
    });

    const telegramIds = members.map(m => m.telegramId);
    const residents = await prisma.user.findMany({
      where: { telegramId: { in: telegramIds } },
    });
    const residentIds = new Set(residents.map(r => r.telegramId));

    const inClub = members.filter(m => residentIds.has(m.telegramId));
    const notInClub = members.filter(m => !residentIds.has(m.telegramId));

    let text = `📊 *Участники которых видел бот:*\n\n`;
    text += `✅ Резиденты клуба (${inClub.length}):\n`;
    text += inClub.map(m => `· ${m.firstName} ${m.lastName || ""} ${m.username ? `@${m.username}` : ""}`).join("\n") || "—";

    text += `\n\n❌ Не в базе клуба (${notInClub.length}):\n`;
    text += notInClub.map(m =>
      `· ${m.firstName} ${m.lastName || ""} ${m.username ? `@${m.username}` : `[${m.telegramId}]`}`
    ).join("\n") || "—";

    text += `\n\n💡 *Как добавить остальных:*\n`;
    text += `1. Попросите участника написать любое сообщение — бот его запомнит\n`;
    text += `2. Или: /addid [TelegramID] [Имя] — добавить по числовому ID\n`;
    text += `3. Или добавьте в веб-панели через раздел «Группы»\n\n`;
    text += `⚠️ _Telegram не позволяет получить всех участников группы сразу — только тех кто пишет сообщения_`;

    await ctx.reply(text, { parse_mode: "Markdown" });
  });

  /** /addid [telegramId] [Имя] [Фамилия] — добавить участника по TG ID напрямую */
  bot.command("addid", async (ctx) => {
    const args = ctx.message.text.split(" ").slice(1);
    const telegramId = args[0];
    const firstName = args[1] || "Резидент";
    const lastName = args[2] || null;

    if (!telegramId || !/^\d+$/.test(telegramId)) {
      await ctx.reply("Использование: /addid [TelegramID] [Имя] [Фамилия]\nПример: /addid 123456789 Иван Попов");
      return;
    }

    const existing = await prisma.user.findUnique({ where: { telegramId } });
    if (existing) {
      await ctx.reply(`ℹ️ ${existing.firstName} уже является резидентом.`);
      return;
    }

    const newUser = await prisma.user.create({
      data: { telegramId, firstName, lastName, source: "bot_group", status: "active" },
    });

    // Если есть в GroupMember — привязываем
    if (ctx.chat) {
      await prisma.groupMember.updateMany({
        where: { telegramId },
        data: { userId: newUser.id },
      });
    }

    await ctx.reply(
      `✅ *${firstName} ${lastName || ""} добавлен как резидент!*\n🆔 TG: ${telegramId}\n\nТеперь он может использовать бот @${cfg.username}`,
      { parse_mode: "Markdown" }
    );
  });

  /** /add [telegramId] — добавить участника как резидента */
  bot.command("add", async (ctx) => {
    const args = ctx.message.text.split(" ").slice(1);
    const telegramId = args[0]?.replace("@", "");

    if (!telegramId) {
      await ctx.reply("Использование: /add [TelegramID или @username]");
      return;
    }

    // Ищем по ID или username
    const existing = await prisma.user.findFirst({
      where: {
        OR: [
          { telegramId },
          { username: telegramId },
        ],
      },
    });

    if (existing) {
      await ctx.reply(`ℹ️ ${existing.firstName} уже является резидентом «Квантум».`);
      return;
    }

    // Ищем в участниках групп
    const groupMember = await prisma.groupMember.findFirst({
      where: {
        OR: [
          { telegramId },
          { username: telegramId },
        ],
      },
    });

    if (!groupMember) {
      await ctx.reply("Участник не найден в группах. Используйте числовой Telegram ID.");
      return;
    }

    // Проверяем дубли
    const dupes = await detectDuplicates(
      groupMember.telegramId,
      groupMember.firstName,
      groupMember.lastName || undefined,
      groupMember.username || undefined
    );

    const newUser = await prisma.user.create({
      data: {
        telegramId: groupMember.telegramId,
        firstName: groupMember.firstName,
        lastName: groupMember.lastName,
        username: groupMember.username,
        source: "bot_group",
        isDuplicate: dupes.length > 0,
        duplicateOfId: dupes[0]?.id,
        status: "active",
      },
    });

    // Обновляем связь в GroupMember
    await prisma.groupMember.updateMany({
      where: { telegramId: groupMember.telegramId },
      data: { userId: newUser.id },
    });

    let reply = `✅ *${newUser.firstName} ${newUser.lastName || ""} добавлен в «Квантум»!*\n`;
    reply += `🆔 TG: ${newUser.telegramId}\n`;
    if (newUser.username) reply += `👤 @${newUser.username}\n`;
    if (dupes.length > 0) {
      reply += `\n⚠️ Обнаружен возможный дубль: ${dupes[0].firstName} ${dupes[0].lastName || ""} (ID: ${dupes[0].id.slice(0, 8)}...)`;
    }

    await ctx.reply(reply, { parse_mode: "Markdown" });
  });

  /** /who @username — найти резидента */
  bot.command("who", async (ctx) => {
    const args = ctx.message.text.split(" ").slice(1);
    const query = args[0]?.replace("@", "");

    if (!query) {
      await ctx.reply("Использование: /who @username или /who [TelegramID]");
      return;
    }

    const user = await prisma.user.findFirst({
      where: {
        OR: [
          { telegramId: query },
          { username: query },
          { firstName: { contains: query } },
        ],
      },
      include: {
        registrations: { include: { event: true }, take: 3, orderBy: { createdAt: "desc" } },
      },
    });

    if (!user) {
      await ctx.reply(`❌ Резидент "${query}" не найден в базе «Квантум».`);
      return;
    }

    let text = `👤 *${user.firstName} ${user.lastName || ""}*\n`;
    if (user.username) text += `@${user.username}\n`;
    text += `🆔 TG: ${user.telegramId}\n`;
    text += `📊 Статус: ${user.status === "active" ? "✅ Активен" : "🚫 Заблокирован"}\n`;
    text += `📅 В клубе с: ${new Date(user.createdAt).toLocaleDateString("ru-RU")}\n`;

    if (user.registrations.length > 0) {
      text += `\n🗓 Последние мероприятия:\n`;
      text += user.registrations.map(r =>
        `· ${r.event.title} — ${r.status === "paid" ? "✅" : "⏳"}`
      ).join("\n");
    }

    if (user.isDuplicate) {
      text += `\n\n⚠️ Помечен как возможный дубль`;
    }

    await ctx.reply(text, { parse_mode: "Markdown" });
  });

  /** /link [telegramId] — привязать участника группы к существующему резиденту (в группе) */
  bot.command("link", async (ctx) => {
    const args = ctx.message.text.split(" ").slice(1);
    if (args.length < 2) {
      await ctx.reply("Использование: /link [telegramId_из_группы] [id_резидента_из_базы]");
      return;
    }

    const [telegramId, residentId] = args;

    const resident = await prisma.user.findFirst({
      where: { OR: [{ id: residentId }, { telegramId: residentId }] },
    });

    if (!resident) {
      await ctx.reply(`❌ Резидент с ID ${residentId} не найден.`);
      return;
    }

    // Обновляем telegramId резидента
    await prisma.user.update({
      where: { id: resident.id },
      data: { telegramId, isDuplicate: false, duplicateOfId: null },
    });

    await ctx.reply(
      `✅ Привязано: *${resident.firstName}* → TG ${telegramId}`,
      { parse_mode: "Markdown" }
    );
  });

  // ─── /start (приватный чат) ────────────────────────────────────────────────────

  bot.start(async (ctx) => {
    if (!isPrivate(ctx)) return;
    // Пришёл по кнопке рассылки из группы: t.me/бот?start=bm_events или ev_<id>.
    // Приветствие с меню не повторяем — человек уже знаком с ботом, ему нужно действие
    const fromButton = startAction(startPayload(ctx));
    if (fromButton) {
      const user = (ctx as unknown as BotCtx).dbUser;
      // Клавиатура меню могла не прийти, если человек ни разу не нажимал /start
      if (user.source !== "bot_start") await welcomeMember(ctx);
      if ("eventId" in fromButton) await showEvent(ctx, fromButton.eventId, true);
      else await menuActions[fromButton.action](ctx);
      return;
    }
    await welcomeMember(ctx);
  });

  /**
   * Кнопка «Запустить бота» из сообщения о допуске. Делает ровно то же, что
   * /start: человеку не нужно знать про команды, достаточно нажать.
   */
  bot.action(START_BUTTON_DATA, async (ctx) => {
    try { await ctx.answerCbQuery(); } catch { /* «часики» не сняли — не беда */ }
    if (!isPrivate(ctx)) return;
    // Убираем кнопку: второе нажатие повторило бы приветствие
    try { await ctx.editMessageReplyMarkup(undefined); } catch { /* сообщение старое — оставим как есть */ }
    // Кружок к /start шлёт общий обработчик команды; кнопка — не команда, шлём сами
    await sendActionVideo(ctx, cfg.id, "start");
    await welcomeMember(ctx);
  });

  /** Приветствие резидента с меню — общее для /start и кнопки «Запустить бота» */
  async function welcomeMember(ctx: Context) {
    const user = (ctx as unknown as BotCtx).dbUser;
    const from = ctx.from!;
    const name = user.firstName;
    // Проверяем до обновления source: /start могут нажать и повторно
    const isFirstJoin = user.source !== "bot_start";

    // Обновляем данные из TG
    await prisma.user.update({
      where: { id: user.id },
      data: {
        firstName: from.first_name || user.firstName,
        lastName: from.last_name ?? user.lastName,
        username: from.username ?? null,
        source: "bot_start",
      },
    });

    const { dialogId } = await loadDialogHistory(user.id);
    await saveMessage({ userId: user.id, dialogId, text: `/start`, fromBot: true });

    await ctx.reply(
      `Привет, ${name}! 👋\n\nДобро пожаловать в «Квантум».\nЯ умный ассистент — просто напишите что вас интересует.`,
      { parse_mode: "Markdown", ...(await mainMenu()) }
    );

    if (isFirstJoin) {
      await fireTrigger("on_first_join", { telegramId: user.telegramId, firstName: user.firstName });
    }
  }

  // ─── Кнопки меню ──────────────────────────────────────────────────────────────

  /** Кнопки со списком ближайших мероприятий */
  async function eventListButtons(): Promise<InlineKeyboardButton[][]> {
    const events = await prisma.event.findMany({
      where: { isActive: true, showInBot: true, date: { gte: new Date() } },
      include: seatsInclude,
      orderBy: { date: "asc" }, take: 10,
    });

    return events.map(ev => {
      const left = seatsLeft(ev.maxParticipants, takenSeats(ev));
      const date = formatMsk(ev.date, { day: "2-digit", month: "short", year: undefined, hour: undefined, minute: undefined });
      const seats = left === null ? "" : ` (${left > 0 ? left + " мест" : "Мест нет"})`;
      return [Markup.button.callback(`${ev.title} — ${date}${seats}`, `ev:${ev.id}`)];
    });
  }

  /** Кнопка меню «events» — и то же действие из кнопки рассылки (bm:events) */
  const onEvents = async (ctx: Context) => {
    await sendActionVideo(ctx, cfg.id, "events");
    if (!isPrivate(ctx)) return;

    const buttons = await eventListButtons();
    if (!buttons.length) {
      await ctx.reply("Нет запланированных мероприятий. Следите за обновлениями! 🔔", await mainMenu());
      return;
    }

    await ctx.reply("📅 <b>Ближайшие мероприятия:</b>", {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });
  };
  bot.hears(menuTrigger("events"), onEvents);

  bot.action("events:root", async (ctx) => {
    const buttons = await eventListButtons();
    await safeEdit(ctx, buttons.length
      ? "📅 <b>Ближайшие мероприятия:</b>"
      : "Нет запланированных мероприятий. Следите за обновлениями! 🔔", buttons);
  });

  bot.action(/^ev:(.+)$/, (ctx) => showEvent(ctx, ctx.match[1], false));
  // Кнопка под рассылкой: карточку шлём новым сообщением — правка заменила бы текст рассылки
  bot.action(/^bev:(.+)$/, (ctx) => showEvent(ctx, ctx.match[1], true));
  // Кнопки гостевого режима, если человек тем временем стал резидентом
  bot.action(/^gev:(.+)$/, (ctx) => showEvent(ctx, ctx.match[1], false));
  bot.action(/^greg:(.+)$/, (ctx) => showEvent(ctx, ctx.match[1], true));

  /** Ответ на нажатие кнопки; при переходе по ссылке t.me/бот?start=… нажатия нет */
  async function answerTap(ctx: Context, text?: string, alert = false) {
    if (!ctx.callbackQuery) {
      if (text) await ctx.reply(text).catch(() => {});
      return;
    }
    await ctx.answerCbQuery(text, alert ? { show_alert: true } : undefined).catch(() => {});
  }

  /**
   * Карточка мероприятия с кнопкой записи. `fresh` — показать новым сообщением:
   * из рассылки и из ссылки ?start=ev_<id>, где править нечего.
   */
  async function showEvent(ctx: Context, eventId: string, fresh: boolean) {
    const user = (ctx as unknown as BotCtx).dbUser;
    const show = async (text: string, buttons: InlineKeyboardButton[][]) => {
      if (!fresh) return safeEdit(ctx, text, buttons);
      await answerTap(ctx);
      await ctx.reply(text, { parse_mode: "HTML", reply_markup: Markup.inlineKeyboard(buttons).reply_markup });
    };

    const event = await prisma.event.findUnique({
      where: { id: eventId },
      include: { category: true, ...seatsInclude },
    });

    if (!event || !event.isActive || !event.showInBot) { await answerTap(ctx, "Мероприятие не найдено — возможно, его уже убрали."); return; }

    const left = seatsLeft(event.maxParticipants, takenSeats(event));
    const noSeats = left !== null && left <= 0;
    const date = formatMsk(event.date, { day: "2-digit", month: "long" });

    const already = await prisma.eventRegistration.findFirst({
      where: { userId: user.id, eventId: event.id, status: { in: ["paid", "pending"] } },
    });

    // Описание — свободный текст админа (а у мероприятий из Google Calendar ещё и
    // перенесённый из HTML). Непарная «*» ломала разбор Markdown: Telegram отвечал
    // 400, обработчик падал, и нажатие на мероприятие визуально не делало ничего.
    const limit = 3000;
    const desc = event.description.length > limit
      ? event.description.slice(0, limit) + "…"
      : event.description;

    const text =
      `📌 <b>${esc(event.title)}</b>\n🏷 ${esc(event.category.name)}\n📅 ${date}\n` +
      `${event.location ? `📍 ${esc(event.location)}\n` : ""}` +
      // seatsLabel уже возвращает готовую фразу — приписка «Мест:» давала
      // «Мест: Мест хватит всем»
      `👥 ${noSeats ? "❌ Мест нет" : seatsLabel(event.maxParticipants, takenSeats(event))}\n` +
      `🎟 ${priceLabel(event)}\n` +
      `\n${esc(desc)}`;

    // Оплатить можно по ссылке, по картинке с QR-кодом или и так и так.
    // У бесплатного мероприятия оплаты нет по определению — даже если реквизиты
    // остались с тех пор, когда оно было платным
    const hasPayment = !event.isFree && (isHttpUrl(event.paymentLink) || !!event.paymentImage);

    const buttons: InlineKeyboardButton[][] = [];
    if (already?.status === "paid") {
      buttons.push([Markup.button.callback("✅ Вы записаны", "noop")]);
      if (isHttpUrl(event.calendarLink)) buttons.push([Markup.button.url("📅 Google Calendar", event.calendarLink!)]);
    } else if (already?.status === "pending") {
      buttons.push([Markup.button.callback("⏳ Ожидает подтверждения", "noop")]);
      if (isHttpUrl(event.paymentLink)) buttons.push([Markup.button.url("💳 Оплатить", event.paymentLink!)]);
      if (event.paymentImage) buttons.push([Markup.button.callback("💳 Реквизиты для оплаты", `pay:${event.id}`)]);
      buttons.push([Markup.button.callback("📎 Отправить чек", `proof:${event.id}`)]);
    } else if (noSeats) {
      buttons.push([Markup.button.callback("❌ Мест нет", "noop")]);
    } else if (hasPayment) {
      // Та же атомарная запись, что и при обращении к AI.
      let result: EventRegistrationResult;
      try {
        result = await registerForEvent(user.id, event.id);
      } catch (error) {
        if (!(error instanceof RegistrationError)) throw error;
        await answerTap(ctx, error.message, true);
        return;
      }
      await notifyRegistration(user, result);
      if (result.registration.status === "paid") {
        const reply = registrationReply(result);
        await show(reply.text, reply.buttons);
        return;
      }
      if (isHttpUrl(event.paymentLink)) {
        buttons.push([Markup.button.url("💳 Записаться и оплатить", event.paymentLink!)]);
      }
      if (event.paymentImage) {
        buttons.push([Markup.button.callback("💳 Реквизиты для оплаты", `pay:${event.id}`)]);
      }
      buttons.push([Markup.button.callback("📎 Уже оплатил — отправить чек", `proof:${event.id}`)]);
    } else if (event.isFree) {
      buttons.push([Markup.button.callback("✅ Записаться бесплатно", `evreg:${event.id}`)]);
    } else {
      // Способа оплаты нет (например, мероприятие пришло из Google Calendar) —
      // раньше в этом случае не появлялось ни одной кнопки и записаться было нельзя
      buttons.push([Markup.button.callback("✅ Записаться", `evreg:${event.id}`)]);
    }

    buttons.push([Markup.button.callback("⬅️ К списку", "events:root")]);

    // С обложкой карточку не «правим», а шлём заново: текстовое сообщение
    // нельзя превратить в фото. Подпись под фото Telegram ограничивает
    // 1024 символами — если описание длиннее, отправляем картинку отдельно
    const cover = photoSource(event.imageUrl);
    if (cover) {
      const keyboard = Markup.inlineKeyboard(buttons).reply_markup;
      await answerTap(ctx);
      try {
        if (text.length <= 1024) {
          await ctx.replyWithPhoto(cover, { caption: text, parse_mode: "HTML", reply_markup: keyboard });
        } else {
          await ctx.replyWithPhoto(cover);
          await ctx.reply(text, { parse_mode: "HTML", reply_markup: keyboard });
        }
        return;
      } catch (e) {
        // Картинка не отправилась (битая ссылка, Telegram не принял) — карточку
        // всё равно надо показать
        console.error("[event] обложка не отправилась:", (e as Error).message);
      }
    }

    await show(text, buttons);
  }

  /** Показать картинку с QR-кодом или реквизитами отдельным сообщением */
  bot.action(/^pay:(.+)$/, async (ctx) => {
    const event = await prisma.event.findUnique({ where: { id: ctx.match[1] } });
    if (!event) { await ctx.answerCbQuery("Не найдено"); return; }

    const photo = photoSource(event.paymentImage);
    if (!photo) {
      // Картинку убрали из панели или файл не читается — оставляем резидента с менеджером
      await ctx.answerCbQuery("Реквизиты недоступны, напишите менеджеру", { show_alert: true });
      return;
    }

    await ctx.answerCbQuery().catch(() => {});
    try {
      await ctx.replyWithPhoto(photo, {
        caption:
          `💳 <b>Оплата участия</b>\n📌 ${esc(event.title)}\n\n` +
          `Оплатите по QR-коду или реквизитам с картинки, затем пришлите чек кнопкой ниже.`,
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [Markup.button.callback("📎 Отправить чек", `proof:${event.id}`)],
          [Markup.button.callback("⬅️ К списку", "events:root")],
        ]).reply_markup,
      });
    } catch (e) {
      console.error("[event] не удалось отправить картинку оплаты:", (e as Error).message);
      await ctx.reply("Не получилось показать реквизиты. Напишите менеджеру, он пришлёт их вручную.");
    }
  });

  /** Запись кнопкой использует те же правила, что и AI. */
  bot.action(/^evreg:(.+)$/, async (ctx) => {
    const user = (ctx as unknown as BotCtx).dbUser;
    let result: EventRegistrationResult;
    try {
      result = await registerForEvent(user.id, ctx.match[1]);
    } catch (error) {
      if (!(error instanceof RegistrationError)) throw error;
      await ctx.answerCbQuery(error.message, { show_alert: true });
      return;
    }
    const reply = registrationReply(result);
    if (result.changed) {
      const { dialogId } = await loadDialogHistory(user.id);
      await saveMessage({
        userId: user.id, dialogId,
        text: `Запись на мероприятие: ${result.event.title}`,
        fromBot: false, needsManager: reply.needsManager,
      });
      await notifyRegistration(user, result);
    }
    await safeEdit(ctx, reply.text, reply.buttons);
  });

  bot.action("noop", ctx => ctx.answerCbQuery());

  // ─── Ожидаем чек оплаты ───────────────────────────────────────────────────────

  // telegramId → eventId (ждём фото/файл как чек)
  bot.action(/^proof:(.+)$/, async (ctx) => {
    const eventId = ctx.match[1];
    const user = (ctx as unknown as BotCtx).dbUser;

    // Раньше ожидание жило в Map в памяти процесса: любой перезапуск бота (а его
    // делает каждый деплой) молча его терял, и присланный чек уходил в диалог,
    // не привязываясь к заявке. Теперь помним в базе.
    await prisma.user.update({
      where: { id: user.id },
      data: { awaitingProofEventId: eventId },
    });

    await ctx.answerCbQuery();
    await ctx.reply(
      "📎 Отправьте скриншот, фото или PDF-файл подтверждения оплаты — и мы подтвердим вашу запись.",
      await mainMenu()
    );
  });

  /** Общая логика сохранения чека */
  async function handlePaymentProof(
    ctx: Context,
    fileId: string,
    fileType: "photo" | "document" | "pdf"
  ) {
    if (!isPrivate(ctx) || !ctx.from) return;
    const telegramId = String(ctx.from.id);
    const user = (ctx as unknown as BotCtx).dbUser;
    console.log("[proof] start", telegramId, fileType);

    const eventId = user.awaitingProofEventId ?? undefined;
    console.log("[proof] pendingEventId", eventId);

    // Ищем pending-регистрацию: либо по eventId из map, либо последнюю
    const reg = await prisma.eventRegistration.findFirst({
      where: {
        userId: user.id,
        status: "pending",
        ...(eventId ? { eventId } : {}),
      },
      include: { event: true },
      orderBy: { createdAt: "desc" },
    });

    if (!reg) {
      await ctx.reply("Не нашёл вашу регистрацию. Сначала выберите мероприятие и нажмите «Записаться».", await mainMenu());
      return;
    }

    await prisma.user.update({ where: { id: user.id }, data: { awaitingProofEventId: null } });

    // Забираем файл себе сразу: file_id перестаёт работать при смене токена бота,
    // а чек менеджеру может понадобиться и через полгода
    const saved = await downloadTelegramFile(fileId, cfg.token, "proofs");
    if (!saved) console.error("[proof] не удалось скачать файл, останется только file_id");

    await prisma.eventRegistration.update({
      where: { id: reg.id },
      data: { proofFileId: fileId, proofFile: saved?.fileName ?? null, proofType: fileType },
    });

    // Уведомляем менеджера. Имя и название экранируем: одна «<» в имени резидента
    // ломала разбор HTML, и уведомление не уходило вовсе
    const notifyText =
      `💳 <b>Чек оплаты от резидента</b>\n\n` +
      `👤 <b>${esc(userName(user))}</b>${ctx.from.username ? ` @${esc(ctx.from.username)}` : ""}\n` +
      `🆔 TG: <code>${telegramId}</code>\n` +
      `📌 Мероприятие: <b>${esc(reg.event.title)}</b>\n\n` +
      `Подтвердите участие в панели управления.`;

    await notifyManager(notifyText, {
      fileId,
      kind: fileType === "photo" ? "photo" : "document",
      caption: `Чек: ${reg.event.title}`,
    });

    await ctx.reply(
      `✅ Спасибо! Чек получен.\n\n📌 *${reg.event.title}*\n\nМенеджер проверит оплату и подтвердит вашу запись. Мы свяжемся с вами в ближайшее время. 🙌`,
      { parse_mode: "Markdown", ...(await mainMenu()) }
    );
  }

  async function handleDialogFile(
    ctx: Context,
    user: BotCtx["dbUser"],
    fileId: string,
    fileType: "photo" | "document" | "pdf",
    caption?: string
  ) {
    const telegramId = String(ctx.from!.id);

    // Забираем файл себе: file_id живёт только пока не сменили токен бота
    const saved = await downloadTelegramFile(fileId, cfg.token, "dialogs");

    const { dialogId } = await loadDialogHistory(user.id);
    const label = caption ? caption : fileType === "photo" ? "📷 Фото" : "📎 Файл";
    await saveMessage({
      userId: user.id,
      dialogId,
      text: label,
      fromBot: false,
      needsManager: true,
      fileId,
      file: saved?.fileName,
      fileType,
    });

    // Пересылаем менеджеру
    const notifyText =
      `📎 <b>Файл от резидента</b>\n\n` +
      `👤 <b>${esc(userName(user))}</b>${ctx.from!.username ? ` @${esc(ctx.from!.username)}` : ""}\n` +
      `🆔 TG: <code>${telegramId}</code>` +
      (caption ? `\n💬 ${esc(caption)}` : "");
    await notifyManager(notifyText, { fileId, kind: fileType === "photo" ? "photo" : "document" });

    await ctx.reply("✅ Файл отправлен менеджеру. Он свяжется с вами в ближайшее время.", await mainMenu());
  }

  bot.on("photo", async (ctx) => {
    if (!isPrivate(ctx)) return;
    console.log("[photo] received from", ctx.from?.id);
    const user = (ctx as unknown as BotCtx).dbUser;
    if (!user) { console.log("[photo] no dbUser"); return; }
    const photo = ctx.message.photo.at(-1)!;

    if (await expectsProof(user)) {
      await handlePaymentProof(ctx, photo.file_id, "photo");
    } else {
      await handleDialogFile(ctx, user, photo.file_id, "photo", ctx.message.caption);
    }
  });

  bot.on("document", async (ctx) => {
    if (!isPrivate(ctx)) return;
    console.log("[document] received from", ctx.from?.id);
    const user = (ctx as unknown as BotCtx).dbUser;
    if (!user) { console.log("[document] no dbUser"); return; }
    const mime = ctx.message.document.mime_type || "";
    const fileType = mime === "application/pdf" ? "pdf" : "document";

    if (await expectsProof(user)) {
      await handlePaymentProof(ctx, ctx.message.document.file_id, fileType);
    } else {
      await handleDialogFile(ctx, user, ctx.message.document.file_id, fileType, ctx.message.caption);
    }
  });

  /**
   * Ждём ли от резидента чек.
   *
   * Кроме явного нажатия «Отправить чек» считаем чеком и файл, присланный просто
   * так, если у резидента ровно одна заявка в ожидании и чека к ней ещё нет:
   * до этого такой файл оседал только в диалоге, а в мероприятиях висело
   * «Чек не прикреплён».
   */
  async function expectsProof(user: BotCtx["dbUser"]): Promise<boolean> {
    if (user.awaitingProofEventId) return true;

    const waiting = await prisma.eventRegistration.findMany({
      where: { userId: user.id, status: "pending", proofFileId: null },
      select: { id: true },
      take: 2,
    });
    return waiting.length === 1;
  }

  // ─── Квантум Кофе ────────────────────────────────────────────────────────────

  /** Кнопка меню «coffee» — и то же действие из кнопки рассылки (bm:coffee) */
  const onCoffee = async (ctx: Context) => {
    await sendActionVideo(ctx, cfg.id, "coffee");
    if (!isPrivate(ctx)) return;
    const user = (ctx as unknown as BotCtx).dbUser;

    // Сотруднику кнопку «Участвовать» не показываем: в подбор он всё равно не
    // попадёт, а молчаливое ожидание пары выглядело бы как поломка
    if (user.isStaff) {
      await ctx.reply(
        `☕ <b>Квантум Кофе</b>\n\n` +
        `Кофе — это знакомства резидентов клуба между собой, поэтому пару здесь подбирают только им.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    // Просто показываем информацию — уведомление менеджеру летит только при нажатии "Участвовать"
    const profile = await prisma.networkingProfile.findUnique({ where: { userId: user.id } });

    let text: string;
    const buttons = [];

    if (profile?.matchedWith) {
      const matched = await prisma.user.findUnique({ where: { id: profile.matchedWith } });
      text = `☕ <b>Квантум Кофе</b>\n\n✅ Ваша пара:\n<b>${matched?.firstName} ${matched?.lastName || ""}</b>\n${matched?.username ? `@${matched.username}` : `TG: ${matched?.telegramId}`}`;
      buttons.push([Markup.button.callback("🔄 Участвовать снова", "net:join")]);
    } else if (profile?.wantsMatch) {
      text =
        `☕ <b>Квантум Кофе</b>\n\n✅ Вы в списке — подбираем вам пару.\n\n` +
        (profile.interest
          ? `Вы ищете: <i>${esc(profile.interest)}</i>`
          : `Расскажите, кто вам сейчас нужен — так пара подберётся точнее.`);
      buttons.push([Markup.button.callback(profile.interest ? "✏️ Изменить запрос" : "✍️ Указать, кого ищу", "net:edit")]);
      buttons.push([Markup.button.callback("❌ Выйти из нетворкинга", "net:leave")]);
    } else {
      text =
        `☕ <b>Квантум Кофе — Нетворкинг</b>\n\n` +
        `Подбираем вам собеседника среди резидентов: смотрим на сферу, опыт и на то, кто кому может быть полезен.\n\n` +
        `Нажмите «Участвовать» — и расскажите, кто вам нужен.`;
      buttons.push([Markup.button.callback("✅ Участвовать", "net:join")]);
    }

    await ctx.reply(text, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });
  };
  bot.hears(menuTrigger("coffee"), onCoffee);

  const pendingNetworking = new Map<string, true>();

  bot.action("net:join", async (ctx) => {
    if (!ctx.from) return;
    const telegramId = String(ctx.from.id);
    const user = await findOrNull(telegramId);
    if (!user?.telegramId) return;
    if (user.isStaff) { await ctx.answerCbQuery("Кофе — для резидентов клуба").catch(() => {}); return; }

    // Добавляем в нетворкинг
    await prisma.networkingProfile.upsert({
      where: { userId: user.id },
      update: { wantsMatch: true, matchedWith: null },
      create: { userId: user.id, wantsMatch: true },
    });

    // Уведомляем менеджера — только здесь, после явного согласия
    await notifyManagerCoffee(ctx, { ...user, telegramId: user.telegramId });

    // Спрашиваем запрос сразу: без него подбор идёт только по анкете, а «кого
    // ищу» — самый точный сигнал
    pendingNetworking.set(telegramId, true);
    await ctx.editMessageText(
      `☕ <b>Вы в списке!</b>\n\nОдним сообщением напишите, <b>кто вам сейчас нужен</b> — например «ищу подрядчика по маркетингу» или «хочу пообщаться с теми, кто прошёл через франшизу».\n\n` +
      `Можно пропустить — тогда подберём по вашей анкете.`,
      { parse_mode: "HTML", ...Markup.inlineKeyboard([[Markup.button.callback("Пропустить", "net:skip")]]) }
    );
    await ctx.answerCbQuery("Вы в списке!");
  });

  /**
   * Запускаем подбор в фоне: модель читает анкеты всех участников, это долго,
   * и держать ради этого нажатие кнопки незачем. Пара уходит менеджеру на
   * подтверждение — резидентам ничего не отправляется.
   */
  function matchInBackground(userId: string, name: string) {
    proposeMatches({ onlyUserId: userId })
      .then(async (res) => {
        if (res.created === 0) return;
        const p = res.pairs[0];
        await notifyManager(
          `☕ <b>Подобрана пара</b>\n\n` +
          `<b>${esc(p.aName)}</b> ⟷ <b>${esc(p.bName)}</b>\n\n` +
          `${esc(p.reason)}\n\n` +
          `Знакомить или отклонить — в панели, раздел «Квантум Кофе».`
        );
      })
      .catch(e => console.error(`[coffee] подбор для ${name} не удался:`, (e as Error).message));
  }

  bot.action("net:skip", async (ctx) => {
    if (!ctx.from) return;
    const telegramId = String(ctx.from.id);
    pendingNetworking.delete(telegramId);
    const user = await findOrNull(telegramId);
    await ctx.answerCbQuery();
    await ctx.editMessageText(
      "☕ Хорошо, подберём пару по вашей анкете. Менеджер свяжется, когда пара найдётся.",
      { parse_mode: "HTML" }
    );
    if (user) matchInBackground(user.id, user.firstName);
  });

  bot.action("net:edit", async (ctx) => {
    const telegramId = String(ctx.from?.id);
    pendingNetworking.set(telegramId, true);
    await ctx.editMessageText("✍️ Напишите одним сообщением, кто вам сейчас нужен:");
    await ctx.answerCbQuery();
  });

  bot.action("net:leave", async (ctx) => {
    const telegramId = String(ctx.from?.id);
    const user = await findOrNull(telegramId);
    if (!user) return;
    await prisma.networkingProfile.upsert({
      where: { userId: user.id },
      update: { wantsMatch: false },
      create: { userId: user.id, wantsMatch: false },
    });
    await ctx.editMessageText("Вы вышли из нетворкинга.");
    await ctx.answerCbQuery();
  });

  // ─── Фотки ────────────────────────────────────────────────────────────────────

  /** Кнопки со списком фотоотчётов */
  async function photoListButtons(): Promise<InlineKeyboardButton[][]> {
    const photos = await prisma.eventPhoto.findMany({
      where: { showInBot: true },
      include: { event: true },
      orderBy: { createdAt: "desc" }, take: 15,
    });
    return photos.map(p => [Markup.button.callback(
      `📸 ${p.event.title} · ${formatMsk(p.event.date, { day: "2-digit", month: "short", year: undefined, hour: undefined, minute: undefined })}`,
      `photo:${p.id}`
    )]);
  }

  // ─── Поиск резидентов ─────────────────────────────────────────────────────────

  /** Кто сейчас ждёт, что следующее сообщение — поисковый запрос */
  const pendingSearch = new Map<string, true>();

  /**
   * Счётчики на сутки: поиск зовёт ИИ, а знакомство — это работа менеджера.
   * В памяти процесса: после перезапуска бота лимит начинается заново — не страшно
   */
  const dailyHits = new Map<string, number[]>();
  function overLimit(key: string, limit: number): boolean {
    const now = Date.now();
    const hits = (dailyHits.get(key) ?? []).filter(t => now - t < 86_400_000);
    if (hits.length >= limit) { dailyHits.set(key, hits); return true; }
    hits.push(now);
    dailyHits.set(key, hits);
    return false;
  }
  const SEARCHES_PER_DAY = 20;
  const INTROS_PER_DAY = 10;

  /** Искать могут сотрудники и действующие резиденты — не вышедшие из клуба */
  const canSearch = (user: { isStaff: boolean; stage: string }) => user.isStaff || user.stage !== "left";

  const SEARCH_PROMPT =
    `🔎 <b>Найти резидента</b>\n\n` +
    `Напишите, кто вам нужен — сферой, задачей или опытом:\n` +
    `• <i>кто занимается логистикой</i>\n` +
    `• <i>опыт выхода на маркетплейсы</i>\n` +
    `• <i>нужен юрист по налогам</i>\n\n` +
    `Я подберу резидентов по анкетам и объясню, чем каждый может помочь.`;

  async function askSearchQuery(ctx: Context) {
    pendingSearch.set(String(ctx.from!.id), true);
    await ctx.reply(SEARCH_PROMPT, { parse_mode: "HTML", ...Markup.inlineKeyboard([[Markup.button.callback("Отмена", "find:cancel")]]) });
  }

  /** Кнопка меню «find» — и то же действие из кнопки рассылки (bm:find) */
  const onFind = async (ctx: Context) => {
    if (!isPrivate(ctx) || !ctx.from) return;
    const user = (ctx as unknown as BotCtx).dbUser;
    if (!canSearch(user)) {
      await ctx.reply("Поиск по резидентам доступен участникам клуба. Если хотите вернуться — напишите менеджеру.", await mainMenu());
      return;
    }
    await askSearchQuery(ctx);
  };
  bot.hears(menuTrigger("find"), onFind);

  /**
   * /find <запрос> — то же самое одной строкой. Сотрудникам в карточках
   * видны контакты, резидентам — кнопка «Познакомиться» через менеджера.
   */
  bot.command("find", async (ctx) => {
    if (!isPrivate(ctx)) return;
    const user = (ctx as unknown as BotCtx).dbUser;
    if (!canSearch(user)) {
      await ctx.reply("Поиск по резидентам доступен участникам клуба.", await mainMenu());
      return;
    }
    const query = ctx.message.text.split(" ").slice(1).join(" ").trim();
    if (query) {
      await runResidentSearch(ctx, user, query);
      return;
    }
    await askSearchQuery(ctx);
  });

  bot.action("find:cancel", async (ctx) => {
    if (ctx.from) pendingSearch.delete(String(ctx.from.id));
    await ctx.answerCbQuery();
    await ctx.editMessageText("Хорошо, поиск отменён.").catch(() => {});
  });

  /** Карточка найденного резидента: сфера, бизнес, о себе и чем полезен */
  function residentCard(r: Awaited<ReturnType<typeof searchResidents>>["found"][number], n: number): string {
    const cut = (t: string, max: number) => (t.length > max ? t.slice(0, max).trimEnd() + "…" : t);
    const lines = [`<b>${n}. ${esc(r.name)}</b>`];
    if (r.bizField) lines.push(`💼 ${esc(cut(r.bizField, 120))}`);
    if (r.bizDescription) lines.push(`🏢 ${esc(cut(r.bizDescription, 400))}`);
    if (r.about) lines.push(`🙂 <i>${esc(cut(r.about, 400))}</i>`);
    if (r.why) lines.push(``, `💡 <b>Чем поможет:</b> ${esc(cut(r.why, 300))}`);
    return lines.join("\n");
  }

  async function runResidentSearch(ctx: Context, user: BotCtx["dbUser"], query: string) {
    if (!user.isStaff && overLimit(`find:${user.id}`, SEARCHES_PER_DAY)) {
      await ctx.reply("Сегодня поисков уже много — продолжим завтра. Если нужно срочно, напишите менеджеру.", await mainMenu());
      return;
    }
    await ctx.sendChatAction("typing");
    let result: Awaited<ReturnType<typeof searchResidents>>;
    try {
      result = await searchResidents(query.slice(0, 500), user.id);
    } catch (e) {
      console.error(`[find] поиск для ${user.firstName} не удался:`, (e as Error).message);
      await ctx.reply("Не получилось выполнить поиск — попробуйте ещё раз чуть позже.", await mainMenu());
      return;
    }

    const again = Markup.inlineKeyboard([[Markup.button.callback("🔎 Искать ещё", "find:again")]]);
    if (result.found.length === 0) {
      await ctx.reply(
        result.scanned === 0
          ? "Анкеты резидентов пока не заполнены — искать не по чему."
          : `По запросу <i>«${esc(query)}»</i> подходящих не нашёл. Попробуйте сформулировать иначе — например, сферой или задачей.`,
        { parse_mode: "HTML", ...again }
      );
      return;
    }

    const count = result.found.length;
    await ctx.reply(
      `🔎 <b>${esc(query.length > 80 ? query.slice(0, 80) + "…" : query)}</b>\n` +
      `Нашёл ${count === 1 ? "одного резидента" : `${count} ${count < 5 ? "резидента" : "резидентов"}`}:`,
      { parse_mode: "HTML" }
    );
    let n = 0;
    for (const r of result.found) {
      n++;
      await ctx.reply(residentCard(r, n), {
        parse_mode: "HTML",
        ...Markup.inlineKeyboard([[user.isStaff
          ? Markup.button.callback("📇 Контакты", `find:card:${r.id}`)
          : Markup.button.callback("🤝 Познакомиться", `find:intro:${r.id}`)]]),
      });
    }
    await ctx.reply(
      user.isStaff
        ? "«Контакты» — открыть карточку. Или ищите ещё."
        : "Нажмите «Познакомиться» — менеджер свяжется и представит вас друг другу.",
      again
    );
  }

  bot.action("find:again", async (ctx) => {
    if (!ctx.from) return;
    const user = await findOrNull(String(ctx.from.id));
    if (!user || !canSearch(user)) { await ctx.answerCbQuery("Поиск доступен участникам клуба").catch(() => {}); return; }
    await ctx.answerCbQuery().catch(() => {});
    await askSearchQuery(ctx);
  });

  /**
   * Резидент просит познакомить. Контакты из поиска не раздаём — менеджер
   * спросит второго, удобно ли, и представит. В панели диалог ждёт ответа
   */
  bot.action(/^find:intro:(.+)$/, async (ctx) => {
    if (!ctx.from) return;
    const user = await findOrNull(String(ctx.from.id));
    if (!user || !canSearch(user)) { await ctx.answerCbQuery("Доступно участникам клуба").catch(() => {}); return; }
    const targetId = ctx.match[1];
    if (targetId === user.id) { await ctx.answerCbQuery("Это вы 🙂").catch(() => {}); return; }
    const t = await prisma.user.findUnique({
      where: { id: targetId },
      select: { firstName: true, lastName: true, username: true, bizField: true, status: true, isDuplicate: true },
    });
    if (!t || t.status === "blocked" || t.isDuplicate) { await ctx.answerCbQuery("Резидент не найден").catch(() => {}); return; }
    if (overLimit(`intro:${user.id}:${targetId}`, 1)) {
      await ctx.answerCbQuery("Запрос уже у менеджера — он скоро свяжется", { show_alert: true }).catch(() => {});
      return;
    }
    if (overLimit(`intro:${user.id}`, INTROS_PER_DAY)) {
      await ctx.answerCbQuery("Сегодня запросов на знакомство уже много — продолжим завтра", { show_alert: true }).catch(() => {});
      return;
    }
    await ctx.answerCbQuery("Передал менеджеру").catch(() => {});

    const name = `${t.firstName}${t.lastName ? " " + t.lastName : ""}`;
    const { dialogId } = await loadDialogHistory(user.id);
    await saveMessage({ userId: user.id, dialogId, text: `🤝 Хочу познакомиться: ${name}`, fromBot: false, needsManager: true });
    await notifyManager(
      `🤝 <b>Резидент просит познакомить</b>\n\n` +
      `Кто: <b>${esc(`${user.firstName}${user.lastName ? " " + user.lastName : ""}`)}</b>${user.username ? ` @${esc(user.username)}` : ""}\n` +
      `С кем: <b>${esc(name)}</b>${t.username ? ` @${esc(t.username)}` : ""}${t.bizField ? ` — ${esc(t.bizField)}` : ""}\n\n` +
      `Нашёл через поиск в боте. Ответить можно в панели, в разделе «Диалоги».`
    );
    // Кнопку на карточке меняем, чтобы было видно: запрос ушёл
    await ctx.editMessageReplyMarkup(Markup.inlineKeyboard([[Markup.button.callback("✅ Запрос у менеджера", "noop")]]).reply_markup).catch(() => {});
    await ctx.reply(`✅ Передал менеджеру — он свяжется и познакомит вас с ${esc(t.firstName)}.`, { parse_mode: "HTML" });
  });

  /** Сотрудник открывает карточку: контакты видны — это служебный поиск */
  bot.action(/^find:card:(.+)$/, async (ctx) => {
    if (!ctx.from) return;
    const user = await findOrNull(String(ctx.from.id));
    if (!user?.isStaff) { await ctx.answerCbQuery("Только для сотрудников").catch(() => {}); return; }
    const t = await prisma.user.findUnique({
      where: { id: ctx.match[1] },
      select: { firstName: true, lastName: true, username: true, telegramId: true, phone: true, paidUntil: true, stage: true, assignee: { select: { firstName: true, lastName: true } } },
    });
    if (!t) { await ctx.answerCbQuery("Карточка не найдена").catch(() => {}); return; }
    await ctx.answerCbQuery().catch(() => {});
    const name = `${t.firstName}${t.lastName ? " " + t.lastName : ""}`;
    const lines = [`👤 <b>${esc(name)}</b>`];
    if (t.username) lines.push(`📎 @${esc(t.username)}`);
    if (t.phone) lines.push(`📱 ${esc(t.phone)}`);
    if (t.telegramId) lines.push(`🆔 <code>${t.telegramId}</code>`);
    if (t.assignee) lines.push(`Куратор: ${esc(`${t.assignee.firstName}${t.assignee.lastName ? " " + t.assignee.lastName : ""}`)}`);
    lines.push(`Стадия: ${esc(t.stage)}${t.paidUntil ? ` · оплачено до ${formatUntil(t.paidUntil)}` : ""}`);
    await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
  });

  /** Кнопка меню «photos» — и то же действие из кнопки рассылки (bm:photos) */
  const onPhotos = async (ctx: Context) => {
    await sendActionVideo(ctx, cfg.id, "photos");
    if (!isPrivate(ctx)) return;
    const buttons = await photoListButtons();

    if (!buttons.length) {
      await ctx.reply("Фотоотчёты появятся после ближайших мероприятий 📸", await mainMenu());
      return;
    }

    await ctx.reply("📷 <b>Фотоотчёты:</b>", {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });
  };
  bot.hears(menuTrigger("photos"), onPhotos);

  bot.action("photos:root", async (ctx) => {
    await safeEdit(ctx, "📷 <b>Фотоотчёты:</b>", await photoListButtons());
  });

  bot.action(/^photo:(.+)$/, async (ctx) => {
    const photo = await prisma.eventPhoto.findUnique({
      where: { id: ctx.match[1] }, include: { event: true },
    });
    if (!photo) { await ctx.answerCbQuery("Не найдено"); return; }

    // Кривая ссылка рушит всё сообщение целиком, поэтому кнопку ставим,
    // только если адрес действительно похож на ссылку
    const link = isHttpUrl(photo.albumUrl);
    const buttons: InlineKeyboardButton[][] = [
      ...(link ? [[Markup.button.url("🔗 Открыть альбом", photo.albumUrl)]] : []),
      [Markup.button.callback("⬅️ Назад", "photos:root")],
    ];

    const limit = 3500;
    const desc = photo.event.description.length > limit
      ? photo.event.description.slice(0, limit) + "…"
      : photo.event.description;

    const text =
      `📸 <b>${esc(photo.event.title)}</b>\n\n${esc(desc)}` +
      (link ? "" : `\n\n🔗 ${esc(photo.albumUrl)}`);

    // Обложка в медиатеке — это обложка карточки и в боте тоже. Внешнюю
    // картинку Telegram забирает по URL, загруженную через панель читаем с
    // диска. Если ссылка битая, ниже остаётся прежняя текстовая карточка.
    const cover = photoSource(photo.coverUrl);
    if (cover) {
      const keyboard = Markup.inlineKeyboard(buttons).reply_markup;
      await ctx.answerCbQuery().catch(() => {});
      try {
        // У подписи к фото предел 1024 символа. Длинное описание отправляем
        // следом отдельным сообщением, не обрезая содержание мероприятия.
        if (text.length <= 1024) {
          await ctx.replyWithPhoto(cover, { caption: text, parse_mode: "HTML", reply_markup: keyboard });
        } else {
          await ctx.replyWithPhoto(cover);
          await ctx.reply(text, { parse_mode: "HTML", reply_markup: keyboard });
        }
        return;
      } catch (e) {
        console.error("[media] обложка не отправилась:", (e as Error).message);
      }
    }

    await safeEdit(ctx, text, buttons);
  });

  // ─── База знаний ──────────────────────────────────────────────────────────────

  /** Кнопка меню «knowledge» — и то же действие из кнопки рассылки (bm:knowledge) */
  const onKnowledge = async (ctx: Context) => {
    await sendActionVideo(ctx, cfg.id, "knowledge");
    if (!isPrivate(ctx)) return;
    await showKnowledgeRoot(ctx);
  };
  bot.hears(menuTrigger("knowledge"), onKnowledge);

  /** Экранируем текст админа: непарная * или _ раньше ломала сообщение целиком */
  function esc(s: string): string {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  /**
   * Перерисовывает сообщение и всегда закрывает «часики» на кнопке.
   * Раньше любая ошибка Telegram (сломанная разметка, «message is not modified»)
   * оставляла кнопку в вечной загрузке.
   */
  async function safeEdit(ctx: Context, text: string, buttons: InlineKeyboardButton[][]) {
    const keyboard = Markup.inlineKeyboard(buttons).reply_markup;
    try {
      await ctx.editMessageText(text, { parse_mode: "HTML", reply_markup: keyboard });
    } catch (e) {
      const msg = (e as Error).message;
      if (!msg.includes("message is not modified")) {
        console.error("[kb] edit failed:", msg);
        try {
          await ctx.editMessageText(text.replace(/<[^>]+>/g, ""), { reply_markup: keyboard });
        } catch {
          // Текст сообщения править нельзя — например, карточка была с обложкой,
          // а у фото-сообщения текста нет. Тогда шлём новое, иначе кнопка
          // «назад» с такой карточки просто ничего не делала
          await ctx.reply(text, { parse_mode: "HTML", reply_markup: keyboard }).catch(() => {});
        }
      }
    }
    await ctx.answerCbQuery().catch(() => {});
  }

  async function showKnowledgeRoot(ctx: Context) {
    const cats = await prisma.knowledgeCategory.findMany({
      where: { parentId: null }, orderBy: { order: "asc" },
    });
    if (!cats.length) { await ctx.reply("База знаний пуста.", await mainMenu()); return; }

    await ctx.reply("📚 <b>База знаний «Квантум»:</b>", {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(
        cats.map(c => [Markup.button.callback(`📁 ${c.name}`, `kb:c:${c.id}`)])
      ).reply_markup,
    });
  }

  bot.action(/^kb:c:(.+)$/, async (ctx) => {
    const cat = await prisma.knowledgeCategory.findUnique({
      where: { id: ctx.match[1] },
      include: { children: { orderBy: { order: "asc" } }, articles: { orderBy: { order: "asc" } } },
    });
    if (!cat) { await ctx.answerCbQuery("Не найдено"); return; }

    const buttons = [
      ...(cat.children ?? []).map(c => [Markup.button.callback(`📁 ${c.name}`, `kb:c:${c.id}`)]),
      ...(cat.articles ?? []).map(a => [Markup.button.callback(`📄 ${a.title}`, `kb:a:${a.id}`)]),
      [Markup.button.callback("⬅️ Назад", cat.parentId ? `kb:c:${cat.parentId}` : "kb:root")],
    ];

    const empty = (cat.children?.length ?? 0) === 0 && (cat.articles?.length ?? 0) === 0;
    await safeEdit(ctx, `📁 <b>${esc(cat.name)}</b>${empty ? "\n\nВ этом разделе пока пусто." : ""}`, buttons);
  });

  bot.action(/^kb:a:(.+)$/, async (ctx) => {
    const art = await prisma.knowledgeArticle.findUnique({ where: { id: ctx.match[1] } });
    if (!art) { await ctx.answerCbQuery("Не найдено"); return; }

    const buttons = [
      ...(art.linkUrl ? [[Markup.button.url("🔗 Открыть ссылку", art.linkUrl)]] : []),
      [Markup.button.callback("⬅️ Назад", `kb:c:${art.categoryId}`)],
    ];

    // Режем текст ДО экранирования и с запасом под заголовок, иначе обрезка
    // разрывает HTML-сущность и Telegram отвергает всё сообщение
    const limit = 3800;
    const body = art.content.length > limit ? art.content.slice(0, limit) + "…" : art.content;

    await safeEdit(ctx, `📄 <b>${esc(art.title)}</b>\n\n${esc(body)}`, buttons);
  });

  bot.action("kb:root", async (ctx) => {
    const cats = await prisma.knowledgeCategory.findMany({ where: { parentId: null }, orderBy: { order: "asc" } });
    await safeEdit(ctx, "📚 <b>База знаний:</b>",
      cats.map(c => [Markup.button.callback(`📁 ${c.name}`, `kb:c:${c.id}`)]));
  });

  // ─── Связаться с менеджером ───────────────────────────────────────────────────

  /** Кнопка меню «manager» — и то же действие из кнопки рассылки (bm:manager) */
  const onManager = async (ctx: Context) => {
    await sendActionVideo(ctx, cfg.id, "manager");
    if (!isPrivate(ctx)) return;
    const user = (ctx as unknown as BotCtx).dbUser;
    const { dialogId } = await loadDialogHistory(user.id);

    await saveMessage({ userId: user.id, dialogId, text: "Запрос на связь с менеджером", fromBot: false, needsManager: true });

    // Раньше запрос только подсвечивался в панели: пока менеджер её не открывал,
    // резидент ждал впустую
    await notifyManager(
      `🙋 <b>Резидент просит связаться</b>\n\n` +
      `👤 <b>${esc(userName(user))}</b>${ctx.from?.username ? ` @${esc(ctx.from.username)}` : ""}\n` +
      `🆔 TG: <code>${user.telegramId}</code>\n\n` +
      `Ответить можно в панели, в разделе «Диалоги».`
    );

    await ctx.reply("✅ Запрос отправлен! Менеджер свяжется с вами в ближайшее время.", await mainMenu());
  };
  bot.hears(menuTrigger("manager"), onManager);

  // ─── Кнопки под рассылками ───────────────────────────────────────────────────

  /** Действия, которые рассылка может повесить на кнопку, — те же, что в меню */
  const menuActions: Record<MenuAction, (ctx: Context) => Promise<void>> = {
    events: onEvents, coffee: onCoffee, find: onFind, photos: onPhotos, knowledge: onKnowledge, manager: onManager,
  };

  bot.action(/^bm:([a-z]+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const run = menuActions[ctx.match[1] as MenuAction];
    if (run) await run(ctx);
  });

  // ─── AI — обработка текста (только приватный чат) ────────────────────────────

  bot.on("text", async (ctx) => {
    if (!isPrivate(ctx)) return;

    const user = (ctx as unknown as BotCtx).dbUser;
    const text = ctx.message.text;
    const telegramId = String(ctx.from.id);

    // Ждём запрос для Квантум Кофе. Раньше это ожидание нигде не считывалось,
    // и ответ резидента уходил в ИИ как обычный вопрос
    // Ждём поисковый запрос «найти резидента»
    if (pendingSearch.has(telegramId)) {
      pendingSearch.delete(telegramId);
      // Неизвестная команда — не запрос
      if (!text.startsWith("/") && canSearch(user)) await runResidentSearch(ctx, user, text);
      return;
    }

    if (pendingNetworking.has(telegramId)) {
      pendingNetworking.delete(telegramId);
      const interest = text.trim().slice(0, 500);

      await prisma.networkingProfile.upsert({
        where: { userId: user.id },
        update: { wantsMatch: true, interest },
        create: { userId: user.id, wantsMatch: true, interest },
      });

      await ctx.reply(
        `☕ Записал: <i>${esc(interest)}</i>\n\nПодбираю вам пару — менеджер свяжется, когда найдётся подходящий человек.`,
        { parse_mode: "HTML", ...(await mainMenu()) }
      );

      await notifyManager(
        `☕ <b>Запрос на Квантум Кофе</b>\n\n` +
        `👤 <b>${esc(userName(user))}</b>${ctx.from?.username ? ` @${esc(ctx.from.username)}` : ""}\n` +
        `🔎 Ищет: ${esc(interest)}`
      );

      matchInBackground(user.id, user.firstName);
      return;
    }

    // Проверяем статус диалога — если менеджер ведёт чат, AI не вмешивается
    const activeDialog = await prisma.dialog.findFirst({
      where: { userId: user.id },
      orderBy: { updatedAt: "desc" },
      include: { messages: { orderBy: { createdAt: "desc" }, take: 1 } },
    });

    if (activeDialog?.status === "manager" || activeDialog?.status === "needs_manager") {
      // Менеджер ведёт диалог или ждёт ответа — сохраняем сообщение, AI молчит.
      // Кнопки меню при этом работают нормально (они обрабатываются выше через action/hears).
      const last = activeDialog.messages[0];
      // Первое сообщение в новой «тишине»: предыдущим был ответ бота/менеджера или
      // сообщений ещё нет. Дальше подряд идущие сообщения подтверждением не сопровождаем.
      const firstInTurn = !last || last.fromBot || last.fromAdmin;

      await saveMessage({
        userId: user.id,
        dialogId: activeDialog.id,
        text,
        fromBot: false,
        // Менеджер уже отвечал — возвращаем диалог в «ждёт ответа», иначе новое
        // сообщение не попадёт ни в счётчик, ни в уведомления
        needsManager: activeDialog.status === "manager",
      });

      if (firstInTurn) {
        // Подтверждение НЕ сохраняем в переписку: это служебная отметка, а не часть
        // разговора — и заодно она не сбивает определение «первого сообщения в серии»
        await ctx.reply(
          "✅ Ваше сообщение передано менеджеру — он ответит здесь же, в этом чате.",
          await mainMenu()
        ).catch(() => {});
      }
      return;
    }

    // "Печатает..." + загрузка контекста и истории параллельно
    const [, { dialogId, messages: history }, context] = await Promise.all([
      ctx.sendChatAction("typing"),
      loadDialogHistory(user.id, 6),
      buildBotContext(user.id, user.firstName, telegramId),
    ]);

    // Сохраняем сообщение юзера, пробрасываем dialogId в ctx
    const newDialogId = await saveMessage({ userId: user.id, dialogId, text, fromBot: false });

    let aiResponse;
    try {
      const ai = await loadBotAISettings(cfg.id, { model: cfg.aiModel, promptExtra: cfg.aiPromptExtra });
      aiResponse = await processUserMessage({ userMessage: text, history, context, ai });
      console.log(`[ai] action=${aiResponse.action} user=${user.firstName}`);
    } catch (err) {
      console.error("[ai] processUserMessage failed:", err);
      aiResponse = { reply: "Ошибка соединения с AI. Попробуйте позже.", action: "none", needsManager: false };
    }

    // Действие: показать мероприятия
    let extraMarkup = undefined;

    if (aiResponse.action === "show_events") {
      const filter = aiResponse.params?.filter || "all";
      const categoryName = aiResponse.params?.category;
      const events = await prisma.event.findMany({
        where: {
          isActive: true, showInBot: true, date: { gte: new Date() },
          ...(filter === "week" ? { isThisWeek: true } : {}),
          ...(filter === "month" ? { isThisMonth: true } : {}),
          ...(categoryName ? { category: { name: { contains: categoryName } } } : {}),
        },
        include: { category: true, ...seatsInclude },
        orderBy: { date: "asc" }, take: 8,
      });
      if (events.length) {
        extraMarkup = Markup.inlineKeyboard(
          events.map(ev => {
            const date = formatMsk(ev.date, { day: "2-digit", month: "short", year: undefined, hour: undefined, minute: undefined });
            // Через seatsLeft, а не вычитанием: у мероприятия без лимита
            // maxParticipants равен нулю, и разность давала «Мест нет» там,
            // где мест на самом деле сколько угодно
            const left = seatsLeft(ev.maxParticipants, takenSeats(ev));
            const seats = left === null ? "" : ` · ${left > 0 ? left + " мест" : "Мест нет"}`;
            return [Markup.button.callback(
              `${ev.title} · ${date}${seats}`,
              `ev:${ev.id}`
            )];
          })
        ).reply_markup;
      }
    }

    // Модель хотела записать, но человек явно не просил — спрашиваем кнопками
    if (aiResponse.action === "confirm_event" && aiResponse.params?.eventId) {
      extraMarkup = Markup.inlineKeyboard([
        [Markup.button.callback("✅ Записаться", `evreg:${aiResponse.params.eventId}`)],
        [Markup.button.callback("Подробнее о мероприятии", `ev:${aiResponse.params.eventId}`)],
      ]).reply_markup;
    }

    if (aiResponse.action === "register_event" && aiResponse.params?.eventId) {
      try {
        const result = await registerForEvent(user.id, aiResponse.params.eventId);
        const reply = registrationReply(result);
        // Текст AI не подтверждает запись: пользователю говорим результат БД.
        aiResponse.reply = reply.text;
        aiResponse.needsManager = reply.needsManager;
        extraMarkup = Markup.inlineKeyboard(reply.buttons).reply_markup;
        await notifyRegistration(user, result);
      } catch (error) {
        if (!(error instanceof RegistrationError)) throw error;
        aiResponse.reply = error.message;
        aiResponse.action = "none";
        aiResponse.needsManager = false;
      }
    }

    if (aiResponse.action === "show_knowledge") {
      await showKnowledgeRoot(ctx);
    }

    // Сохраняем AI-ответ. Если модель попросила живого человека или резидент прямо
    // об этом написал — помечаем диалог как ждущий ответа менеджера.
    const escalate = aiResponse.needsManager === true || wantsHuman(text);
    await saveMessage({
      userId: user.id, dialogId: newDialogId,
      text: aiResponse.reply, fromBot: true,
      needsManager: escalate,
    });
    if (escalate) {
      console.log(`[dialog] нужен менеджер: ${user.firstName} (${user.telegramId})`);
      // Бот сам понял, что нужен живой человек — менеджер должен узнать сразу,
      // а не при следующем заходе в панель
      await notifyManager(
        `💬 <b>Диалогу нужен менеджер</b>\n\n` +
        `👤 <b>${esc(userName(user))}</b>${ctx.from?.username ? ` @${esc(ctx.from.username)}` : ""}\n` +
        `🆔 TG: <code>${user.telegramId}</code>\n\n` +
        `Вопрос резидента:\n<i>${esc(text.slice(0, 300))}</i>`
      );
    }

    // Используем HTML — он устойчивее чем Markdown: AI иногда возвращает
    // незакрытые *, _ или [] что ломает Markdown-парсер Telegram.
    // Если в тексте нет HTML-тегов — эскейпим спецсимволы чтобы не сломать парсер.
    const replyText = aiResponse.reply;
    const hasHtmlTags = /<(b|i|a|code|pre)\b/i.test(replyText);
    const safeText = hasHtmlTags
      ? replyText
      : replyText.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

    try {
      await ctx.reply(safeText, {
        parse_mode: "HTML",
        ...(extraMarkup ? { reply_markup: extraMarkup } : await mainMenu()),
      });
    } catch {
      // Крайний случай — отправляем без форматирования
      await ctx.reply(replyText.replace(/<[^>]+>/g, ""), await mainMenu());
    }
  });

  // ─── AI в группах — ответ на упоминание или реплай на бота ──────────────────

  bot.on("text", async (ctx) => {
    if (!isGroup(ctx)) return;

    const rawText = ctx.message.text;
    const botUsername = ctx.botInfo.username;
    const isReplyToBot = ctx.message.reply_to_message?.from?.id === ctx.botInfo.id;
    const isMentioned = rawText.toLowerCase().includes(`@${botUsername.toLowerCase()}`);

    if (!isReplyToBot && !isMentioned) return;

    const cleanText = rawText
      .replace(new RegExp(`@${botUsername}`, "gi"), "")
      .trim();

    if (!cleanText) {
      await ctx.reply("Слушаю — задайте вопрос 👋", {
        reply_parameters: { message_id: ctx.message.message_id },
      });
      return;
    }

    await ctx.sendChatAction("typing");

    // Без расписания ассистент отвечал в группе, что данных о мероприятиях у него
    // нет, и начинал их выдумывать — даём ему тот же список, что и в личке
    const [digest, ai] = await Promise.all([
      buildEventsDigest(),
      loadBotAISettings(cfg.id, { model: cfg.aiModel, promptExtra: cfg.aiPromptExtra }),
    ]);

    const systemPrompt =
      `Ты — AI-ассистент бизнес-клуба «Квантум». Отвечаешь коротко и по делу в Telegram-группе. ` +
      `Пиши только по-русски; название клуба — «Квантум», никогда латиницей.\n\n` +
      `БЛИЖАЙШИЕ МЕРОПРИЯТИЯ:\n${digest}\n\n` +
      `Отвечай о мероприятиях только по этому списку. Ничего не добавляй от себя: ни дат, ни адресов, ни цен, ` +
      `которых здесь нет — если данных не хватает, скажи, что уточнит менеджер.\n` +
      `Если подходящих мероприятий несколько — назови 2-3 на выбор, коротко, и предложи записаться ` +
      `в личке у бота${cfg.username ? ` @${cfg.username}` : ""}. Если вопрос расплывчатый, не угадывай: ` +
      `уточни, что именно интересует.\n` +
      // Ответ уходит в группу без разметки: звёздочки и теги отобразились бы как есть
      `Пиши обычным текстом, без разметки — никаких звёздочек, решёток и HTML-тегов.` +
      `${ai.promptExtra ? "\n" + ai.promptExtra : ""}`;

    try {
      const reply = await askAI(
        [{ role: "system", content: systemPrompt }, { role: "user", content: cleanText }],
        false,
        ai.model || undefined
      );
      await ctx.reply(reply, {
        reply_parameters: { message_id: ctx.message.message_id },
      });
    } catch {
      await ctx.reply("Не удалось получить ответ. Попробуйте позже.", {
        reply_parameters: { message_id: ctx.message.message_id },
      });
    }
  });

}
