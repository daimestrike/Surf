import { Markup, type Context } from "telegraf";
import type { InlineKeyboardButton } from "telegraf/types";
import { formatMsk } from "../lib/msk";
import { isHttpUrl } from "../lib/user-input";
import { seatsLabel, seatsLeft, priceLabel } from "../lib/event-input";
import { photoSource } from "../lib/uploads";
import { RegistrationError } from "../lib/event-registration";
import { openEvents, openEvent, guestBookings, registerGuest, residentByPhone } from "../lib/guest-events";
import type { BotRuntime } from "./types";

/**
 * Гостевой режим клубного бота: человек без карточки резидента видит
 * открытые мероприятия и записывается на них гостем (lib/guest-events.ts).
 *
 * Работает только в личке и только для незнакомцев — резидентов ведёт обычное
 * меню. Сообщения записавшегося гостя (вопрос, чек об оплате) уходят менеджеру.
 */

const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const NO_PHONE = "Записаться без номера";
const seatsOf = (ev: { maxParticipants: number; registrations: unknown[]; guests: unknown[] }) => ev.registrations.length + ev.guests.length;

export function createGuestMode(rt: BotRuntime) {
  /** Ждём номер: кто → на какое мероприятие. Полчаса, потом забываем */
  const pending = new Map<string, { eventId: string; at: number }>();
  const pendingFor = (id: string) => {
    const p = pending.get(id);
    if (!p || Date.now() - p.at > 30 * 60_000) { pending.delete(id); return null; }
    return p;
  };

  const answer = (ctx: Context, text?: string, alert = false) =>
    ctx.callbackQuery ? ctx.answerCbQuery(text, alert ? { show_alert: true } : undefined).catch(() => {}) : Promise.resolve();

  const reply = async (ctx: Context, text: string, buttons: InlineKeyboardButton[][] = [], edit = false) => {
    const markup = buttons.length ? Markup.inlineKeyboard(buttons).reply_markup : undefined;
    if (edit && ctx.callbackQuery) {
      try { await ctx.editMessageText(text, { parse_mode: "HTML", reply_markup: markup }); return; } catch { /* старое сообщение — пришлём новое */ }
    }
    await ctx.reply(text, { parse_mode: "HTML", ...(markup ? { reply_markup: markup } : {}) });
  };

  async function listButtons(): Promise<InlineKeyboardButton[][]> {
    const events = await openEvents();
    return events.map(ev => {
      const date = formatMsk(ev.date, { day: "2-digit", month: "short", year: undefined, hour: undefined, minute: undefined });
      const left = seatsLeft(ev.maxParticipants, seatsOf(ev));
      return [Markup.button.callback(`${ev.title} — ${date}${left !== null && left <= 0 ? " (мест нет)" : ""}`, `gev:${ev.id}`)];
    });
  }

  /** Список открытых мероприятий. Нет ни одного — молчим (false) */
  async function showList(ctx: Context, edit = false, intro = "🎟 <b>Открытые мероприятия</b>\n\nНа них можно прийти гостем — без членства в клубе:"): Promise<boolean> {
    const buttons = await listButtons();
    if (!buttons.length) return false;
    await reply(ctx, intro, buttons, edit);
    return true;
  }

  async function showEvent(ctx: Context, eventId: string, edit: boolean) {
    const ev = await openEvent(eventId);
    if (!ev) {
      await answer(ctx, "Запись на это мероприятие закрыта", true);
      if (!ctx.callbackQuery) await showList(ctx);
      return;
    }
    await answer(ctx);
    const telegramId = String(ctx.from!.id);
    const mine = ev.guests.find(g => g.telegramId === telegramId)
      ?? (await guestBookings(telegramId)).find(g => g.eventId === ev.id);
    const left = seatsLeft(ev.maxParticipants, seatsOf(ev));
    const desc = ev.description.length > 1500 ? `${ev.description.slice(0, 1500)}…` : ev.description;
    const text =
      `📌 <b>${esc(ev.title)}</b>\n🏷 ${esc(ev.category.name)}\n📅 ${formatMsk(ev.date, { day: "2-digit", month: "long" })}\n` +
      `${ev.location ? `📍 ${esc(ev.location)}\n` : ""}` +
      `👥 ${left !== null && left <= 0 ? "❌ Мест нет" : seatsLabel(ev.maxParticipants, seatsOf(ev))}\n` +
      `🎟 ${priceLabel(ev)}\n` +
      (desc ? `\n${esc(desc)}` : "");
    const buttons: InlineKeyboardButton[][] = [];
    if (mine) buttons.push([Markup.button.callback(mine.status === "paid" ? "✅ Вы записаны" : "⏳ Ждём оплату", "noop")]);
    else if (left !== null && left <= 0) buttons.push([Markup.button.callback("❌ Мест нет", "noop")]);
    else buttons.push([Markup.button.callback("✅ Записаться гостем", `greg:${ev.id}`)]);
    if (mine && mine.status !== "paid") buttons.push(...payButtons(ev));
    buttons.push([Markup.button.callback("← Все открытые", "gevs")]);
    await reply(ctx, text, buttons, edit);
  }

  function payButtons(ev: { id: string; isFree: boolean; paymentLink: string | null; paymentImage: string | null }): InlineKeyboardButton[][] {
    if (ev.isFree) return [];
    const out: InlineKeyboardButton[][] = [];
    if (isHttpUrl(ev.paymentLink)) out.push([Markup.button.url("💳 Оплатить", ev.paymentLink!)]);
    if (ev.paymentImage) out.push([Markup.button.callback("💳 Реквизиты для оплаты", `gpay:${ev.id}`)]);
    return out;
  }

  /** «Записаться гостем»: сначала спросим телефон — можно и без него */
  async function askPhone(ctx: Context, eventId: string) {
    const ev = await openEvent(eventId);
    if (!ev) { await answer(ctx, "Запись на это мероприятие закрыта", true); return; }
    await answer(ctx);
    pending.set(String(ctx.from!.id), { eventId, at: Date.now() });
    await ctx.reply(
      `Записываю вас гостем на «${ev.title}».\n\nПоделитесь номером телефона — по нему менеджер свяжется, если что-то изменится. Можно и без номера.`,
      Markup.keyboard([[Markup.button.contactRequest("📱 Поделиться номером")], [NO_PHONE]]).resize().oneTime(),
    );
  }

  async function book(ctx: Context, eventId: string, phone: string | null) {
    const from = ctx.from!;
    pending.delete(String(from.id));
    let res;
    try {
      res = await registerGuest(eventId, from, phone);
    } catch (e) {
      if (!(e instanceof RegistrationError)) throw e;
      await ctx.reply(`Не получилось записать: ${e.message}`, Markup.removeKeyboard());
      return;
    }
    const { event: ev, guest, created } = res;
    const date = formatMsk(ev.date, { day: "2-digit", month: "long" });
    const paid = guest.status === "paid";
    const text = !created
      ? `Вы уже записаны на «${esc(ev.title)}» 👌`
      : paid
        ? `✅ <b>Вы записаны гостем</b>\n\n📌 ${esc(ev.title)}\n📅 ${date}${ev.location ? `\n📍 ${esc(ev.location)}` : ""}\n\nДо встречи!`
        : `📝 <b>Вы записаны гостем</b>\n\n📌 ${esc(ev.title)}\n📅 ${date}\n🎟 ${priceLabel(ev)}\n\nУчастие подтвердится после оплаты. Пришлите сюда чек — я передам менеджеру.`;
    await ctx.reply(text, { parse_mode: "HTML", ...Markup.removeKeyboard() });
    if (!paid) {
      const pay = payButtons(ev);
      if (pay.length) await ctx.reply("Оплата участия:", Markup.inlineKeyboard(pay));
    }
    if (created) {
      await rt.notifyManager(
        `🎟 <b>Гость записался на открытое мероприятие</b>\n\n` +
        `📌 ${esc(ev.title)} · ${date}\n` +
        `👤 <b>${esc(`${guest.firstName} ${guest.lastName ?? ""}`.trim())}</b>${from.username ? ` @${esc(from.username)}` : ""}\n` +
        (guest.phone ? `📱 <code>${esc(guest.phone)}</code>\n` : "") +
        `🆔 TG: <code>${from.id}</code>\n\n` +
        (paid ? "Уже в списке участников." : "Ждёт оплаты — подтвердите в панели, когда придёт чек."),
      );
    }
  }

  async function sendPaymentImage(ctx: Context, eventId: string) {
    const ev = await openEvent(eventId);
    const photo = ev ? photoSource(ev.paymentImage) : null;
    if (!ev || !photo) { await answer(ctx, "Реквизиты недоступны — напишите сюда, передам менеджеру", true); return; }
    await answer(ctx);
    await ctx.replyWithPhoto(photo, { caption: `💳 Оплата участия\n📌 ${ev.title}\n\nПосле оплаты пришлите сюда чек.` }).catch(async () => {
      await ctx.reply("Не удалось показать реквизиты — напишите сюда, передам менеджеру.");
    });
  }

  /** Сообщение записавшегося гостя — менеджеру: вопрос или чек об оплате */
  async function forwardToManager(ctx: Context, bookings: Awaited<ReturnType<typeof guestBookings>>) {
    const from = ctx.from!;
    const msg = ctx.message as { text?: string; caption?: string; photo?: Array<{ file_id: string }>; document?: { file_id: string } } | undefined;
    if (!msg) return false;
    const text = msg.text ?? msg.caption ?? "";
    const file = msg.photo?.length ? { fileId: msg.photo[msg.photo.length - 1].file_id, kind: "photo" as const }
      : msg.document ? { fileId: msg.document.file_id, kind: "document" as const } : undefined;
    if (!text && !file) return false;
    const events = bookings.map(b => `«${esc(b.event.title)}» ${formatMsk(b.event.date, { day: "2-digit", month: "short" })}`).join(", ");
    const ok = await rt.notifyManager(
      `💬 <b>Сообщение от гостя</b>${file ? " (вложение ниже)" : ""}\n\n` +
      `👤 <b>${esc(`${from.first_name} ${from.last_name ?? ""}`.trim())}</b>${from.username ? ` @${esc(from.username)}` : ""} · TG <code>${from.id}</code>\n` +
      `🎟 Записан гостем: ${events}\n\n${esc(text)}`,
      file,
      // Гость сам заявку в клуб не подаст — решение у менеджера под его сообщением
      { inline_keyboard: [[{ text: "✅ Впустить в клуб", callback_data: `jg:${from.id}` }]] },
    );
    await ctx.reply(ok ? "Передал менеджеру 👌 Он ответит здесь или позвонит." : "Не получилось передать — попробуйте чуть позже.");
    return true;
  }

  return {
    /**
     * Апдейт от незнакомца. true — обработали как гостя; false — пусть идёт
     * обычный путь незнакомца (поиск в списке резидентов, заявка на доступ)
     */
    async handle(ctx: Context): Promise<boolean> {
      if (ctx.chat?.type !== "private" || !ctx.from) return false;
      const telegramId = String(ctx.from.id);
      const data = (ctx.callbackQuery as { data?: string } | undefined)?.data ?? "";
      if (data === "gevs") { await answer(ctx); if (!await showList(ctx, true)) await reply(ctx, "Открытых мероприятий сейчас нет.", [], true); return true; }
      const cb = /^(gev|greg|gpay):(.+)$/.exec(data);
      if (cb) {
        if (cb[1] === "gev") await showEvent(ctx, cb[2], true);
        else if (cb[1] === "greg") await askPhone(ctx, cb[2]);
        else await sendPaymentImage(ctx, cb[2]);
        return true;
      }
      if (data === "noop") { await answer(ctx); return true; }

      const text = (ctx.message as { text?: string } | undefined)?.text ?? "";
      // Ссылка на открытое мероприятие: t.me/бот?start=ev_<id>
      const link = /^\/start\s+ev_([A-Za-z0-9]{6,40})$/.exec(text);
      if (link && await openEvent(link[1])) { await showEvent(ctx, link[1], false); return true; }

      const wait = pendingFor(telegramId);
      if (wait && text === NO_PHONE) { await book(ctx, wait.eventId, null); return true; }

      const bookings = await guestBookings(telegramId);
      if (!bookings.length) return false;
      // Уже записан гостем: /start — напомнить, что он записан, остальное — менеджеру
      if (text.startsWith("/start")) {
        const list = bookings.map(b => `• «${esc(b.event.title)}» — ${formatMsk(b.event.date, { day: "2-digit", month: "long" })}${b.status === "paid" ? "" : " (ждём оплату)"}`).join("\n");
        await ctx.reply(`Здравствуйте! Вы записаны гостем:\n${list}\n\nНапишите сюда, если есть вопрос, — передам менеджеру.`, { parse_mode: "HTML" });
        await showList(ctx, false, "Другие открытые мероприятия:");
        return true;
      }
      return forwardToManager(ctx, bookings);
    },

    /** После приветствия незнакомца — предложить открытые мероприятия, если они есть */
    async offer(ctx: Context) {
      await showList(ctx, false, "А пока можно прийти гостем на открытые мероприятия клуба 👇");
    },

    /**
     * Номер для записи гостем. true — записали; false — номер не для гостя
     * (не ждали его или это резидент: тогда обычный путь найдёт карточку)
     */
    async contact(ctx: Context, phone: string): Promise<boolean> {
      const wait = pendingFor(String(ctx.from!.id));
      if (!wait) return false;
      if (await residentByPhone(phone)) {
        pending.delete(String(ctx.from!.id));
        return false;
      }
      await book(ctx, wait.eventId, phone);
      return true;
    },
  };
}
