import { Markup, type Context } from "telegraf";
import type { InlineKeyboardButton } from "telegraf/types";
import type { Tournament, TournamentEntry } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { photoSource } from "../lib/uploads";
import { downloadTelegramFile } from "../lib/tg-download";
import { isBotManager } from "../lib/notify-manager";
import {
  CATEGORIES, LIMITED_CATEGORIES, STATUS_LABEL, TournamentError,
  currentTournament, tournamentText, tournamentDate, findResident, savePhone, entrySummary,
  feeKeyboard, receiptKeyboard, chatKeyboard, sendRequisites, confirmPayment, rejectReceipt, esc, rub,
  type TournamentSender,
} from "../lib/tournament";
import type { BotRuntime, ManagerKeyboard } from "./types";

/**
 * Модуль «Турнир»: регистрация на турнир (падел и т.п.) в отдельном боте.
 * Анкета, уведомление организатору, реквизиты по его кнопке, чек и
 * подтверждение оплаты. Логика и тексты — src/lib/tournament.ts.
 *
 * Шаг анкеты хранится в заявке: бот перезапустили посреди анкеты — человек
 * продолжает с того же вопроса.
 */
export function registerTournament(rt: BotRuntime, opts: { sender?: TournamentSender } = {}) {
  const { bot, cfg, notifyManager } = rt;
  const isPrivate = (ctx: Context) => ctx.chat?.type === "private";
  const ack = async (ctx: Context, text?: string) => { try { await ctx.answerCbQuery(text); } catch { /* не беда */ } };
  const kb = (rows: InlineKeyboardButton[][]) => Markup.inlineKeyboard(rows);
  const phoneKeyboard = Markup.keyboard([[Markup.button.contactRequest("📱 Поделиться номером")]]).resize().oneTime();
  const channelKeyboard = (t: Tournament) => (t.channelUrl ? kb([[Markup.button.url("📢 Канал КВАНТУМ", t.channelUrl)]]) : {});

  // ─── Кнопки организатора ────────────────────────────────────────────────────

  /** Дописать итог под уведомлением и убрать кнопки, чтобы не нажали второй раз */
  async function done(ctx: Context, note: string) {
    const message = ctx.callbackQuery?.message;
    const before = message && "text" in message ? message.text : "";
    try {
      await ctx.editMessageText(`${esc(before ?? "")}\n\n${note}`, { parse_mode: "HTML" });
    } catch {
      try { await ctx.reply(note, { parse_mode: "HTML" }); } catch { /* решение всё равно принято */ }
    }
  }

  async function managerOnly(ctx: Context) {
    if (await isBotManager(cfg.id, ctx.from?.id)) return true;
    await ack(ctx, "Это решение принимает организатор");
    return false;
  }

  bot.action(/^tf:(r|g):(.+)$/, async (ctx) => {
    if (!await managerOnly(ctx)) return;
    try {
      const e = await sendRequisites(ctx.match[2], ctx.match[1] === "r" ? "resident" : "guest", opts.sender);
      await ack(ctx, "Реквизиты отправлены");
      await done(ctx, `💳 Реквизиты отправлены: ${rub(e.fee ?? 0)} (${ctx.match[1] === "r" ? "резидент" : "гость"})`);
    } catch (err) {
      await ack(ctx, err instanceof TournamentError ? err.message.slice(0, 190) : "Не вышло — попробуйте в панели");
      if (!(err instanceof TournamentError)) throw err;
    }
  });

  bot.action(/^tp:(.+)$/, async (ctx) => {
    if (!await managerOnly(ctx)) return;
    try {
      const r = await confirmPayment(ctx.match[1], opts.sender);
      await ack(ctx, r.already ? "Уже подтверждено" : "Оплата подтверждена");
      await done(ctx, r.already ? "✅ Оплата уже была подтверждена" : `✅ Оплата подтверждена${r.notified === false ? `\n⚠️ Участнику не дошло: ${esc(r.error ?? "")}` : ""}`);
    } catch (err) {
      await ack(ctx, err instanceof TournamentError ? err.message : "Не вышло");
      if (!(err instanceof TournamentError)) throw err;
    }
  });

  bot.action(/^tx:(.+)$/, async (ctx) => {
    if (!await managerOnly(ctx)) return;
    try {
      const r = await rejectReceipt(ctx.match[1], opts.sender);
      await ack(ctx, "Попросили прислать чек заново");
      await done(ctx, `↩️ Чек не принят — попросили прислать заново${r.notified === false ? `\n⚠️ Участнику не дошло: ${esc(r.error ?? "")}` : ""}`);
    } catch (err) {
      await ack(ctx, err instanceof TournamentError ? err.message : "Не вышло");
      if (!(err instanceof TournamentError)) throw err;
    }
  });

  // ─── Анкета ────────────────────────────────────────────────────────────────

  const entryOf = (t: Tournament, telegramId: string) =>
    prisma.tournamentEntry.findUnique({ where: { tournamentId_telegramId: { tournamentId: t.id, telegramId } } });

  /** Заявка человека на текущий турнир (с турниром) */
  async function current(ctx: Context) {
    const t = await currentTournament();
    if (!t) return null;
    const e = await entryOf(t, String(ctx.from!.id));
    return e ? { t, e } : null;
  }

  const save = (e: TournamentEntry, data: Partial<TournamentEntry>) =>
    prisma.tournamentEntry.update({ where: { id: e.id }, data });

  async function askPhone(ctx: Context) {
    await ctx.reply("Укажите ваш номер телефона (или нажмите «Поделиться номером»).", phoneKeyboard);
  }
  async function askEntrepreneur(ctx: Context) {
    await ctx.reply("Являетесь ли вы предпринимателем?", kb([
      [Markup.button.callback("Да, я предприниматель", "tn:ent:y")],
      [Markup.button.callback("Нет, не являюсь предпринимателем", "tn:ent:n")],
    ]));
  }
  async function askCategory(ctx: Context) {
    const cats = CATEGORIES.map((c, i) => Markup.button.callback(c, `tn:cat:${i}`));
    await ctx.reply("Какая у вас игровая категория?", kb([
      cats.slice(0, 3), cats.slice(3, 6),
      [Markup.button.callback("Не знаю, прошу помочь определиться", "tn:cat:u")],
    ]));
  }
  async function askPartner(ctx: Context) {
    await ctx.reply("Есть ли у вас напарник?", kb([
      [Markup.button.callback("Да, есть", "tn:pt:yes")],
      [Markup.button.callback("Нет, но найду самостоятельно до турнира", "tn:pt:self")],
      [Markup.button.callback("Нет, нужна помощь в подборе напарника", "tn:pt:help")],
    ]));
  }
  async function askRacket(ctx: Context) {
    await ctx.reply("Есть ли у вас своя ракетка?", kb([[Markup.button.callback("Да", "tn:rk:y"), Markup.button.callback("Нет", "tn:rk:n")]]));
  }
  async function askKids(ctx: Context, t: Tournament) {
    await ctx.reply(esc(tournamentText(t, "kidsText")), { parse_mode: "HTML", ...kb([
      [Markup.button.callback("Интересно, хочу записать ребёнка", "tn:kd:y")],
      [Markup.button.callback("Пока не актуально", "tn:kd:n")],
    ]) });
  }

  /** Анкета заполнена: участнику — «зафиксирована» и чат, организатору — заявка */
  async function submit(ctx: Context, t: Tournament, e: TournamentEntry) {
    const resident = await findResident(e.telegramId, e.phoneDigits);
    const saved = await save(e, { step: "done", status: "new", submittedAt: new Date(), residentId: resident?.id ?? null });
    const buttons: InlineKeyboardButton[][] = [];
    if (t.chatUrl) buttons.push([Markup.button.url("💬 Перейти в чат", t.chatUrl)]);
    buttons.push([Markup.button.callback("Я уже в чате", "tn:inchat")]);
    await ctx.reply(esc(tournamentText(t, "doneText")), { parse_mode: "HTML", ...kb(buttons) });
    await notifyManager(
      `🎾 <b>Подана заявка на турнир!</b>\n«${esc(t.title)}» — ${esc(tournamentDate(t))}\n\n${entrySummary(saved, resident)}\n\n` +
      `Выберите взнос — бот отправит участнику реквизиты и QR:`,
      undefined,
      feeKeyboard(t, saved.id) as ManagerKeyboard,
    );
  }

  /** Первый экран: афиша, приветствие, первый вопрос */
  async function begin(ctx: Context, t: Tournament) {
    const from = ctx.from!;
    const telegramId = String(from.id);
    const fresh = {
      botId: cfg.id, username: from.username ?? null,
      tgName: `${from.first_name ?? ""} ${from.last_name ?? ""}`.trim(),
      step: "name", status: "draft", statusReason: "",
      entrepreneur: null, category: null, categoryAgreed: null, partner: null, partnerInfo: "", racket: null, kids: null,
    };
    await prisma.tournamentEntry.upsert({
      where: { tournamentId_telegramId: { tournamentId: t.id, telegramId } },
      update: fresh,
      create: { tournamentId: t.id, telegramId, ...fresh },
    });
    const welcome = esc(tournamentText(t, "welcomeText"));
    const poster = photoSource(t.poster);
    let shown = false;
    if (poster && welcome.length <= 1024) {
      try { await ctx.replyWithPhoto(poster, { caption: welcome, parse_mode: "HTML" }); shown = true; } catch { /* без афиши */ }
    }
    if (!shown) await ctx.reply(welcome, { parse_mode: "HTML" });
    await ctx.reply("Укажите вашу фамилию и имя:", Markup.removeKeyboard());
  }

  /** Что сказать тому, кто уже подал заявку и снова пришёл */
  async function statusReply(ctx: Context, t: Tournament, e: TournamentEntry) {
    if (e.status === "paid") {
      await ctx.reply(`Вы зарегистрированы на «${esc(t.title)}» ✅ Ждём вас ${esc(tournamentDate(t))}.`, { parse_mode: "HTML", ...(chatKeyboard(t) ? { reply_markup: chatKeyboard(t) as never } : {}) });
      return;
    }
    const hint = e.status === "awaiting_payment" ? "\n\nКак оплатите — пришлите сюда чек фотографией или файлом."
      : e.status === "receipt" ? "\n\nЧек у организатора на проверке — подтвердим здесь." : "";
    await ctx.reply(`Ваша заявка на «${esc(t.title)}» уже у нас. Статус: <b>${esc(STATUS_LABEL[e.status] ?? e.status)}</b>.${hint}\n\nЕсть вопрос — напишите сюда, передадим организатору.`, { parse_mode: "HTML" });
  }

  bot.start(async (ctx) => {
    if (!isPrivate(ctx) || !ctx.from) return;
    const payload = String((ctx as { payload?: string }).payload ?? "").trim();
    const t = await currentTournament(/^t_(.+)$/.exec(payload)?.[1]);
    if (!t) {
      await ctx.reply("Регистрация на турнир сейчас закрыта. Следите за анонсами — скоро откроем новую 🎾");
      return;
    }
    const e = await entryOf(t, String(ctx.from.id));
    if (e && !["draft", "rejected"].includes(e.status)) { await statusReply(ctx, t, e); return; }
    await begin(ctx, t);
  });

  /** Ответ кнопкой: только на текущий вопрос, старые кнопки молча гасим */
  async function answer(ctx: Context, step: string, run: (t: Tournament, e: TournamentEntry) => Promise<void>) {
    const cur = await current(ctx);
    if (!cur || cur.e.step !== step || cur.e.status !== "draft") { await ack(ctx, "Этот вопрос уже позади"); return; }
    await ack(ctx);
    try { await ctx.editMessageReplyMarkup(undefined); } catch { /* кнопки останутся — не страшно */ }
    await run(cur.t, cur.e);
  }

  bot.action(/^tn:ent:(y|n)$/, ctx => answer(ctx, "entrepreneur", async (t, e) => {
    if (ctx.match[1] === "y") {
      await save(e, { entrepreneur: true, step: "category" });
      await askCategory(ctx);
      return;
    }
    await save(e, { entrepreneur: false, step: "done", status: "rejected", statusReason: "не предприниматель" });
    await ctx.reply(esc(tournamentText(t, "notEntrepreneurText")), { parse_mode: "HTML", ...channelKeyboard(t) });
  }));

  bot.action(/^tn:cat:(\d|u)$/, ctx => answer(ctx, "category", async (t, e) => {
    const category = ctx.match[1] === "u" ? "unknown" : CATEGORIES[Number(ctx.match[1])];
    if (!category) return;
    if (LIMITED_CATEGORIES.has(category)) {
      await save(e, { category, step: "categoryB" });
      await ctx.reply(esc(tournamentText(t, "categoryBText")), { parse_mode: "HTML", ...kb([[
        Markup.button.callback("Да, готов(а)", "tn:cb:y"), Markup.button.callback("Нет", "tn:cb:n"),
      ]]) });
      return;
    }
    await save(e, { category, step: "partner" });
    if (category === "unknown") await ctx.reply("Хорошо, организатор поможет определиться с категорией 👌");
    await askPartner(ctx);
  }));

  bot.action(/^tn:cb:(y|n)$/, ctx => answer(ctx, "categoryB", async (t, e) => {
    if (ctx.match[1] === "y") {
      await save(e, { categoryAgreed: true, step: "partner" });
      await askPartner(ctx);
      return;
    }
    await save(e, { categoryAgreed: false, step: "done", status: "rejected", statusReason: "не согласен с условиями категории" });
    await ctx.reply(
      "Понимаем! Этот турнир рассчитан на игроков категорий D–C+, поэтому сейчас зарегистрировать вас не получится. " +
      "Будем рады видеть вас на следующих турнирах КВАНТУМ 🎾",
      channelKeyboard(t),
    );
  }));

  bot.action(/^tn:pt:(yes|self|help)$/, ctx => answer(ctx, "partner", async (_t, e) => {
    const partner = ctx.match[1];
    if (partner === "yes") {
      await save(e, { partner, step: "partnerInfo" });
      await ctx.reply("Укажите имя и телефон вашего напарника:");
      return;
    }
    await save(e, { partner, step: "racket" });
    if (partner === "help") await ctx.reply("Хорошо, организатор поможет подобрать напарника 🤝");
    await askRacket(ctx);
  }));

  bot.action(/^tn:rk:(y|n)$/, ctx => answer(ctx, "racket", async (t, e) => {
    await save(e, { racket: ctx.match[1] === "y", step: "kids" });
    if (ctx.match[1] === "n") await ctx.reply(esc(tournamentText(t, "racketText")), { parse_mode: "HTML" });
    await askKids(ctx, t);
  }));

  bot.action(/^tn:kd:(y|n)$/, ctx => answer(ctx, "kids", async (t, e) => {
    const saved = await save(e, { kids: ctx.match[1] === "y" });
    await submit(ctx, t, saved);
  }));

  bot.action("tn:inchat", async (ctx) => {
    await ack(ctx);
    await ctx.reply("Отлично, тогда вы уже знаете, где будет вся необходимая информация. Мы очень ценим, что вы уже являетесь участником нашего сообщества!");
  });

  // ─── Телефон ────────────────────────────────────────────────────────────────

  async function gotPhone(ctx: Context, e: TournamentEntry, raw: string) {
    const phone = savePhone(raw);
    if (!phone) { await ctx.reply("Не похоже на номер телефона — напишите, например, +7 900 123-45-67, или нажмите «Поделиться номером».", phoneKeyboard); return; }
    await save(e, { ...phone, step: "entrepreneur" });
    await ctx.reply("Спасибо 👍", Markup.removeKeyboard());
    await askEntrepreneur(ctx);
  }

  bot.on("contact", async (ctx) => {
    if (!isPrivate(ctx) || !ctx.from) return;
    const cur = await current(ctx);
    if (!cur || cur.e.step !== "phone") return;
    const contact = ctx.message.contact;
    if (String(contact.user_id ?? "") !== String(ctx.from.id)) {
      await ctx.reply("Пожалуйста, отправьте свой номер кнопкой «Поделиться номером» или напишите его.", phoneKeyboard);
      return;
    }
    await gotPhone(ctx, cur.e, contact.phone_number);
  });

  // ─── Чек ────────────────────────────────────────────────────────────────────

  async function receipt(ctx: Context, fileId: string, kind: "photo" | "document", fileName?: string) {
    const cur = await current(ctx);
    if (!cur || cur.e.status === "draft") {
      await ctx.reply(cur ? "Сначала ответьте, пожалуйста, на вопросы анкеты 🙏" : "Чтобы зарегистрироваться на турнир, нажмите /start");
      return;
    }
    const { t, e } = cur;
    if (["rejected", "cancelled"].includes(e.status)) { await ctx.reply("Заявка закрыта. Если это ошибка — напишите сюда, передадим организатору."); return; }
    const saved = await downloadTelegramFile(fileId, cfg.token, "proofs");
    const paid = e.status === "paid";
    const updated = await save(e, {
      receiptFileId: fileId, receiptFile: saved?.fileName ?? null, receiptType: kind, receiptAt: new Date(),
      ...(paid ? {} : { status: "receipt" }),
    });
    await ctx.reply(paid
      ? "Оплата уже подтверждена ✅ Файл передали организатору."
      : "Спасибо! Чек получен ✅ Организатор проверит оплату и подтвердит здесь.");
    await notifyManager(
      `💰 <b>ЧЕК ОБ ОПЛАТЕ</b> — «${esc(t.title)}»\n\n` +
      `👤 <b>${esc(updated.fullName || updated.tgName)}</b>${updated.username ? ` @${esc(updated.username)}` : ""}\n` +
      `📱 <code>${esc(updated.phone ?? "—")}</code>\n` +
      `💳 Взнос: ${updated.fee ? rub(updated.fee) : "реквизиты ещё не отправляли"}\n` +
      `📎 ${kind === "photo" ? "фото" : `файл${fileName ? ` ${esc(fileName)}` : ""}`} — следующим сообщением` +
      (paid ? "\n\nОплата уже подтверждена раньше." : ""),
      { fileId, kind },
      paid ? undefined : receiptKeyboard(updated.id) as ManagerKeyboard,
    );
  }

  bot.on("photo", async (ctx) => {
    if (!isPrivate(ctx) || !ctx.from) return;
    const photo = ctx.message.photo[ctx.message.photo.length - 1];
    await receipt(ctx, photo.file_id, "photo");
  });

  bot.on("document", async (ctx) => {
    if (!isPrivate(ctx) || !ctx.from) return;
    await receipt(ctx, ctx.message.document.file_id, "document", ctx.message.document.file_name);
  });

  // ─── Текст: ответы анкеты или вопрос организатору ──────────────────────────

  bot.on("text", async (ctx) => {
    if (!isPrivate(ctx) || !ctx.from) return;
    const text = ctx.message.text.trim();
    if (text.startsWith("/")) return;
    const cur = await current(ctx);
    if (!cur) {
      const t = await currentTournament();
      if (t) await begin(ctx, t);
      else await ctx.reply("Регистрация на турнир сейчас закрыта. Следите за анонсами 🎾");
      return;
    }
    const { t, e } = cur;
    if (e.status === "draft") {
      if (e.step === "name") {
        if (text.length < 2 || text.length > 120) { await ctx.reply("Напишите, пожалуйста, фамилию и имя:"); return; }
        await save(e, { fullName: text, step: "phone" });
        await askPhone(ctx);
      } else if (e.step === "phone") {
        await gotPhone(ctx, e, text);
      } else if (e.step === "partnerInfo") {
        await save(e, { partnerInfo: text.slice(0, 300), step: "racket" });
        await askRacket(ctx);
      } else {
        await ctx.reply("Выберите, пожалуйста, вариант кнопкой в сообщении выше 👆");
      }
      return;
    }
    if (e.status === "rejected") {
      await ctx.reply("Если ответили по ошибке — нажмите /start и заполните анкету заново. Вопрос организатору можно написать сюда — передадим.");
    }
    const ok = await notifyManager(
      `💬 <b>Сообщение участника турнира</b> — «${esc(t.title)}»\n\n` +
      `👤 <b>${esc(e.fullName || e.tgName)}</b>${e.username ? ` @${esc(e.username)}` : ""} · TG <code>${e.telegramId}</code>\n` +
      `📱 <code>${esc(e.phone ?? "—")}</code> · ${esc(STATUS_LABEL[e.status] ?? e.status)}\n\n${esc(text.slice(0, 1500))}`,
    );
    if (e.status !== "rejected") await ctx.reply(ok ? "Передали организатору 👌 Ответим здесь или позвоним." : "Не получилось передать — попробуйте чуть позже.");
  });
}
