import { sendActionVideo } from "../lib/video-notes";
import { Markup, Context } from "telegraf";
import type { InlineKeyboardButton } from "telegraf/types";
import { prisma } from "../lib/prisma";
import { downloadTelegramFile } from "../lib/tg-download";
import { phoneDigits } from "../lib/invite";
import { htmlToPlain } from "../lib/tg-html";
import { photoSource } from "../lib/uploads";
import { registerPresale } from "./presale";
import { registerLeadDecisions, leadDecisionKeyboard } from "./lead-decisions";
import type { BotRuntime } from "./types";

/**
 * Продажа входа в клуб людям снаружи.
 *
 * Путь: человек приходит по рекламе → видит тарифы → оставляет телефон →
 * получает реквизиты → присылает чек → менеджер подтверждает в панели → человек
 * получает персональную ссылку в клубного бота и становится резидентом.
 *
 * Лиды живут отдельно от резидентов: пока оплата не подтверждена, человек не
 * должен попадать ни в список резидентов, ни в рассылки клуба.
 */

/** Стадии воронки. Держим в базе, а не в памяти: перезапуск не должен терять заявку */
const STATUS = {
  new: "new",
  tariffPicked: "contacted",
  awaitingPayment: "awaiting_payment",
  awaitingProof: "awaiting_proof",
  proofSent: "proof_sent",
  paid: "paid",
  rejected: "rejected",
} as const;

/**
 * Стадии, которые ведёт менеджер в воронке панели: одобрение, встреча,
 * верификация, договор. Нажатия в боте не должны откатывать их назад —
 * человек, которого уже позвали на встречу, может заново потыкать тарифы
 */
const MANAGER_STAGES = new Set(["approved", "meeting", "verification", "contract", "paid"]);
const keepOrSet = (current: string, wanted: string) => (MANAGER_STAGES.has(current) ? current : wanted);

export function registerSales(rt: BotRuntime) {
  const { bot, cfg, notifyManager } = rt;
  // «Принять в клуб» под уведомлениями о заявках
  registerLeadDecisions(rt);

  const isPrivate = (ctx: Context) => ctx.chat?.type === "private";

  /**
   * Снять «часики» с нажатой кнопки.
   *
   * Намеренно не роняем обработчик: этот вызов отваливается сам по себе —
   * у нажатия истёк срок, моргнула сеть — и тогда терялся бы весь шаг воронки.
   * Человек уже нажал кнопку, его выбор важнее анимации.
   */
  const ack = async (ctx: Context) => {
    try { await ctx.answerCbQuery(); } catch { /* показать «часики» не вышло — не беда */ }
  };

  const esc = (s: string) =>
    String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const leadName = (l: { firstName: string; lastName: string | null }) =>
    `${l.firstName}${l.lastName ? " " + l.lastName : ""}`;

  const priceLabel = (t: { price: number; period: string }) =>
    `${t.price.toLocaleString("ru-RU")} ₽${t.period ? " " + t.period : ""}`;

  /** Заявка этого человека у этого бота. Повторный /start продолжает начатую */
  async function findOrCreateLead(ctx: Context) {
    const from = ctx.from!;
    const where = { botId_telegramId: { botId: cfg.id, telegramId: String(from.id) } };

    const existing = await prisma.lead.findUnique({ where });
    if (existing) {
      // Имя в Telegram могло смениться — держим свежим, но не затираем пустым
      const fresh = {
        username: from.username ?? existing.username,
        firstName: from.first_name || existing.firstName,
        lastName: from.last_name ?? existing.lastName,
      };
      return prisma.lead.update({ where, data: fresh });
    }

    return prisma.lead.create({
      data: {
        botId: cfg.id,
        telegramId: String(from.id),
        username: from.username ?? null,
        firstName: from.first_name || "Без имени",
        lastName: from.last_name ?? null,
        status: STATUS.new,
      },
    });
  }

  async function activeTariffs() {
    return prisma.tariff.findMany({
      where: { isActive: true },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    });
  }

  async function tariffButtons(): Promise<InlineKeyboardButton[][]> {
    const list = await activeTariffs();
    return list.map(t => [Markup.button.callback(`${t.title} — ${priceLabel(t)}`, `tar:${t.id}`)]);
  }

  const phoneKeyboard = Markup.keyboard([
    [Markup.button.contactRequest("📱 Поделиться номером")],
  ]).resize().oneTime();

  /** Показывает список тарифов — с него начинается и /start, и возврат «назад» */
  async function showTariffs(ctx: Context, greeting: string) {
    const buttons = await tariffButtons();

    if (buttons.length === 0) {
      await ctx.reply(
        `${greeting}\n\nСейчас идёт обновление условий вступления — менеджер свяжется с вами и всё расскажет.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    await ctx.reply(`${greeting}\n\nВыберите подходящий вариант:`, {
      parse_mode: "HTML",
      ...Markup.inlineKeyboard(buttons),
    });
  }

  // Знакомство с клубом: экраны, вопросы и приглашение. Заявка у них с продажами
  // общая, поэтому воронка получает те же помощники, а не заводит свои
  const presale = registerPresale(rt, { findOrCreateLead, esc, ack, leadName, phoneKeyboard });

  // ─── Вход ───────────────────────────────────────────────────────────────────

  bot.start(async (ctx) => {
    if (!isPrivate(ctx) || !ctx.from) return;
    const lead = await findOrCreateLead(ctx);

    // Уже оплатил — второй раз продавать нечего, отправляем в клуб
    if (lead.status === STATUS.paid) {
      const link = await clubLinkFor(lead.userId);
      await ctx.reply(
        link
          ? `Вы уже с нами 🎉\n\nВход в клуб — по ссылке: ${link}`
          : "Вы уже с нами 🎉 Менеджер свяжется с вами и пришлёт доступ.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Метка из ссылки: t.me/бот?start=<метка>. По ней потом видно, откуда человек
    const payload = String((ctx as { payload?: string }).payload ?? "").trim();

    // Прайс сразу — для тех, кто уже решил вступать: менеджер даёт им отдельную
    // ссылку ?start=tariffs. Холодный человек с рекламы идёт через знакомство
    if (payload === "tariffs") {
      await showTariffs(ctx, `Здравствуйте, ${esc(ctx.from.first_name)}! 👋\n\nЭто бот вступления в <b>«Квантум»</b>.`);
      return;
    }

    await presale.start(ctx, lead, payload || null);
  });

  /**
   * Ссылка на клубного бота для того, кто уже оплатил.
   *
   * Код приглашения не нужен: Telegram ID у человека один на все боты, и при
   * подтверждении оплаты он уже записан в карточку резидента — клубный бот
   * узнаёт его сразу по первому /start.
   */
  async function clubLinkFor(userId: string | null): Promise<string | null> {
    if (!userId) return null;
    const club = await prisma.bot.findFirst({ where: { isPrimary: true } });
    return club?.username ? `https://t.me/${club.username}` : null;
  }

  // ─── Выбор тарифа ───────────────────────────────────────────────────────────

  bot.action(/^tar:(.+)$/, async (ctx) => {
    await ack(ctx);
    const tariff = await prisma.tariff.findUnique({ where: { id: ctx.match[1] } });
    if (!tariff || !tariff.isActive) {
      await ctx.reply("Этот вариант больше не доступен — выберите другой.");
      return;
    }

    await sendActionVideo(ctx, cfg.id, "sales:tariff");
    const text =
      `<b>${esc(tariff.title)}</b>\n` +
      `${esc(priceLabel(tariff))}\n` +
      (tariff.description ? `\n${esc(htmlToPlain(tariff.description))}\n` : "");

    await ctx.reply(text, {
      parse_mode: "HTML",
      ...Markup.inlineKeyboard([
        [Markup.button.callback("Оставить заявку", `apply:${tariff.id}`)],
        [Markup.button.callback("← К вариантам", "sales:root")],
      ]),
    });
  });

  bot.action("sales:root", async (ctx) => {
    await ack(ctx);
    await sendActionVideo(ctx, cfg.id, "sales:root");
    await showTariffs(ctx, "Варианты вступления:");
  });

  bot.action(/^apply:(.+)$/, async (ctx) => {
    await ack(ctx);
    if (!ctx.from) return;

    const tariff = await prisma.tariff.findUnique({ where: { id: ctx.match[1] } });
    if (!tariff || !tariff.isActive) {
      await ctx.reply("Этот вариант больше не доступен — выберите другой.");
      return;
    }

    await sendActionVideo(ctx, cfg.id, "sales:apply");
    const lead = await findOrCreateLead(ctx);
    await prisma.lead.update({
      where: { id: lead.id },
      data: { tariffId: tariff.id, status: keepOrSet(lead.status, lead.phone ? STATUS.awaitingPayment : STATUS.tariffPicked) },
    });

    // Телефон уже знаем — сразу к оплате
    if (lead.phone) {
      await sendPaymentInfo(ctx, tariff);
      return;
    }

    await ctx.reply(
      "Отлично! Поделитесь номером телефона — по нему менеджер свяжется с вами и оформит вступление.",
      phoneKeyboard
    );
  });

  // ─── Телефон ────────────────────────────────────────────────────────────────

  bot.on("contact", async (ctx) => {
    if (!isPrivate(ctx) || !ctx.from) return;
    const contact = ctx.message.contact;

    // Чужой контакт: так можно было бы оформить заявку на другого человека
    if (String(contact.user_id ?? "") !== String(ctx.from.id)) {
      await ctx.reply("Пожалуйста, отправьте свой номер кнопкой «Поделиться номером».", phoneKeyboard);
      return;
    }

    const lead = await findOrCreateLead(ctx);
    const updated = await prisma.lead.update({
      where: { id: lead.id },
      data: {
        phone: contact.phone_number,
        phoneDigits: phoneDigits(contact.phone_number),
        status: keepOrSet(lead.status, lead.tariffId ? STATUS.awaitingPayment : STATUS.tariffPicked),
      },
    });

    await ctx.reply("Записал 👍", Markup.removeKeyboard());

    // Человек пришёл из знакомства за приглашением — прайс ему сейчас показывать
    // нечего: дальше с ним говорит менеджер и зовёт на гостевую встречу.
    // На каком именно шаге стоит воронка, знает она сама: её сценарий правится
    // в панели, и зашивать сюда ключ шага больше нельзя
    if (await presale.handlePhone(ctx, updated)) return;

    const tariff = updated.tariffId
      ? await prisma.tariff.findUnique({ where: { id: updated.tariffId } })
      : null;

    if (tariff) {
      await sendPaymentInfo(ctx, tariff);
    } else {
      await showTariffs(ctx, "Осталось выбрать вариант вступления.");
    }

    await notifyManager(
      `🧲 <b>Новая заявка</b>\n\n` +
      `👤 <b>${esc(leadName(updated))}</b>${updated.username ? ` @${esc(updated.username)}` : ""}\n` +
      `📱 <code>${esc(updated.phone ?? "")}</code>\n` +
      (tariff ? `💳 ${esc(tariff.title)} — ${esc(priceLabel(tariff))}\n` : "") +
      `\nПринять можно кнопкой ниже или в панели, раздел «Продажи».`,
      undefined,
      leadDecisionKeyboard(updated.id)
    );
  });

  /** Реквизиты выбранного тарифа: ссылка, картинка и текст — что заполнено */
  async function sendPaymentInfo(ctx: Context, tariff: {
    id: string; title: string; price: number; period: string;
    paymentLink: string | null; paymentImage: string | null; paymentInfo: string;
  }) {
    await sendActionVideo(ctx, cfg.id, "sales:payment");
    const parts = [
      `<b>${esc(tariff.title)}</b>`,
      `К оплате: <b>${esc(priceLabel(tariff))}</b>`,
    ];
    if (tariff.paymentInfo) parts.push("", esc(htmlToPlain(tariff.paymentInfo)));
    if (tariff.paymentLink) parts.push("", `Оплатить: ${esc(tariff.paymentLink)}`);

    const keyboard = Markup.inlineKeyboard([
      [Markup.button.callback("Я оплатил — отправить чек", `paid:${tariff.id}`)],
    ]);

    // Картинка с QR или реквизитами — второй способ оплаты рядом со ссылкой.
    // Загруженный в панели файл Telegram сам не скачает: наш /api/payment-image/…
    // — относительный адрес, поэтому такую картинку отдаём файлом с диска
    const photo = photoSource(tariff.paymentImage);
    if (photo) {
      try {
        await ctx.replyWithPhoto(photo, {
          caption: parts.join("\n"),
          parse_mode: "HTML",
          ...keyboard,
        });
        return;
      } catch {
        // Картинка не отправилась — не повод потерять реквизиты
      }
    }

    await ctx.reply(parts.join("\n"), { parse_mode: "HTML", ...keyboard });
  }

  // ─── Чек ────────────────────────────────────────────────────────────────────

  bot.action(/^paid:(.+)$/, async (ctx) => {
    await ack(ctx);
    if (!ctx.from) return;

    const lead = await findOrCreateLead(ctx);
    await prisma.lead.update({
      where: { id: lead.id },
      data: { status: lead.status === STATUS.paid ? lead.status : STATUS.awaitingProof, tariffId: ctx.match[1] },
    });

    await sendActionVideo(ctx, cfg.id, "sales:proof");
    await ctx.reply("Пришлите, пожалуйста, чек или скриншот перевода — фотографией или файлом.");
  });

  /** Чек от лида: сохраняем файл себе и зовём менеджера */
  async function handleProof(
    ctx: Context,
    fileId: string,
    kind: "photo" | "document",
    fileName?: string
  ) {
    const lead = await findOrCreateLead(ctx);

    // Файл скачиваем сразу: file_id перестаёт работать при смене токена бота,
    // а чек может понадобиться и через полгода
    const saved = await downloadTelegramFile(fileId, cfg.token, "proofs");

    const updated = await prisma.lead.update({
      where: { id: lead.id },
      data: {
        status: lead.status === STATUS.paid ? lead.status : STATUS.proofSent,
        proofFileId: fileId,
        proofFile: saved?.fileName ?? null,
        proofType: kind,
      },
    });

    const tariff = updated.tariffId
      ? await prisma.tariff.findUnique({ where: { id: updated.tariffId } })
      : null;

    await ctx.reply(
      "Спасибо! Чек получен ✅\n\nМенеджер проверит оплату и пришлёт вам доступ в клуб — обычно это занимает несколько часов."
    );

    await notifyManager(
      `💰 <b>Чек на проверку</b>\n\n` +
      `👤 <b>${esc(leadName(updated))}</b>${updated.username ? ` @${esc(updated.username)}` : ""}\n` +
      `📱 <code>${esc(updated.phone ?? "не указан")}</code>\n` +
      (tariff ? `💳 ${esc(tariff.title)} — ${esc(priceLabel(tariff))}\n` : "") +
      (fileName ? `📎 ${esc(fileName)}\n` : "") +
      `\nЧек — следующим сообщением. Принять можно кнопкой ниже или в панели, раздел «Продажи».`,
      { fileId, kind },
      leadDecisionKeyboard(updated.id)
    );
  }

  bot.on("photo", async (ctx) => {
    if (!isPrivate(ctx) || !ctx.from) return;
    const photo = ctx.message.photo[ctx.message.photo.length - 1];
    await handleProof(ctx, photo.file_id, "photo");
  });

  bot.on("document", async (ctx) => {
    if (!isPrivate(ctx) || !ctx.from) return;
    const doc = ctx.message.document;
    await handleProof(ctx, doc.file_id, "document", doc.file_name);
  });

  // ─── Всё остальное ──────────────────────────────────────────────────────────

  bot.on("text", async (ctx) => {
    if (!isPrivate(ctx) || !ctx.from) return;

    const lead = await findOrCreateLead(ctx);

    if (lead.status === STATUS.paid) {
      const link = await clubLinkFor(lead.userId);
      await ctx.reply(
        link
          ? `Вы уже резидент 🎉 Вход в клуб: ${link}`
          : "Вы уже с нами 🎉 Менеджер пришлёт доступ."
      );
      return;
    }

    if (lead.status === STATUS.proofSent) {
      await ctx.reply("Чек у менеджера на проверке — как только подтвердит, пришлю вам доступ 🙌");
      return;
    }

    if (lead.status === STATUS.awaitingProof) {
      await ctx.reply("Жду чек — пришлите фотографию или файл. Если передумали, выберите другой вариант: /start");
      return;
    }

    // Вопрос от лида: отвечать за менеджера не берёмся — передаём живому человеку
    await ctx.reply(
      "Спасибо за сообщение! Менеджер ответит вам здесь.\n\nА пока можно посмотреть варианты вступления: /start"
    );

    await notifyManager(
      `💬 <b>Вопрос от лида</b>\n\n` +
      `👤 <b>${esc(leadName(lead))}</b>${lead.username ? ` @${esc(lead.username)}` : ""}\n` +
      `📱 <code>${esc(lead.phone ?? "не указан")}</code>\n\n` +
      `${esc(ctx.message.text.slice(0, 500))}`
    );
  });
}
