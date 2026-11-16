import type { Context } from "telegraf";
import { prisma } from "../lib/prisma";
import { extendMembership } from "../lib/membership-ops";
import { daysLeft, extendedUntil, formatUntil } from "../lib/membership";
import { getManagerChatId } from "../lib/notify-manager";
import type { RenewalAction } from "../lib/membership-digest";
import type { BotRuntime, ManagerKeyboard } from "./types";
import { staffByTelegram } from "./staff";

/**
 * Продления кнопками прямо из утренней сводки.
 *
 * Под сводкой у каждого истекающего (и просроченного за последний месяц) —
 * «🔔 Имя» и «✅ Продлено».
 *
 * 🔔 — сначала показывает менеджеру текст напоминания, и только «📤 Отправить»
 * уходит резиденту от бота клуба. О деньгах бот сам не пишет: каждое
 * напоминание — решение менеджера. Сообщение попадает в «Диалоги», ответ
 * резидента придёт туда же.
 *
 * ✅ — спрашивает срок («по тарифу до …» или 1/3/6/12 месяцев без тарифа) и
 * продлевает так же, как кнопка «Продлить» в карточке (extendMembership):
 * срок от конца текущего периода, запись в истории членства.
 *
 * Строка в сводке меняется на итог: видно, что уже сделано, а что нет.
 */

type Kb = ManagerKeyboard["inline_keyboard"];
type Btn = Kb[number][number];

const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const cb = (b: Btn) => ("callback_data" in b ? b.callback_data : "");
/** Кнопка-итог: нажимать нечего, но id в ней — чтобы строку можно было найти снова */
const noop = (userId: string) => `rn:noop:${userId}`;

/** Короткое имя для кнопки: «Иван Петров» → «Иван П.» — в кнопке мало места */
const short = (name: string) => {
  const [first, ...rest] = name.trim().split(/\s+/);
  const last = rest.join(" ");
  const s = last ? `${first} ${last[0]}.` : first;
  return s.length > 22 ? `${s.slice(0, 21)}…` : s;
};

/** Ряд кнопок под сводкой для одного человека */
const actionRow = (a: RenewalAction): Btn[] => [
  { text: `🔔 ${short(a.name)}`, callback_data: `rn:r:${a.id}` },
  { text: "✅ Продлено", callback_data: `rn:p:${a.id}` },
];

export function renewalKeyboard(actions: RenewalAction[]): ManagerKeyboard | undefined {
  return actions.length ? { inline_keyboard: actions.map(actionRow) } : undefined;
}

/** «Версия» срока: если его успели поменять в панели, второе продление не пройдёт */
const ver = (d: Date | null) => (d ? Math.floor(d.getTime() / 1000).toString(36) : "0");

/** Текст напоминания резиденту. Видит менеджер до отправки */
export function reminderText(firstName: string, paidUntil: Date, now = new Date()): string {
  const left = daysLeft(paidUntil, now);
  const date = formatUntil(paidUntil);
  const body = left < 0
    ? `Членство в клубе «Квантум» закончилось ${date}. Чтобы продлить, ответьте на это сообщение — пришлю реквизиты.`
    : left === 0
      ? `Ваше членство в клубе «Квантум» заканчивается сегодня. Чтобы продлить без перерыва, ответьте на это сообщение — пришлю реквизиты.`
      : `Ваше членство в клубе «Квантум» действует до ${date}. Чтобы продлить без перерыва, ответьте на это сообщение — пришлю реквизиты.`;
  return `${esc(firstName)}, добрый день! ${body}`;
}

const answer = async (ctx: Context, text = "") => {
  try { await ctx.answerCbQuery(text); } catch { /* «часики» не сняли — не беда */ }
};

/** Клавиатура сообщения, на котором нажали, и замена одного ряда в ней */
function currentKeyboard(ctx: Context): Kb {
  const msg = ctx.callbackQuery?.message as { reply_markup?: { inline_keyboard?: Kb } } | undefined;
  return msg?.reply_markup?.inline_keyboard ?? [];
}
async function replaceRow(ctx: Context, userId: string, row: Btn[], kb = currentKeyboard(ctx)) {
  const next = kb.map(r => (r.some(b => cb(b).includes(userId)) ? row : r));
  try { await ctx.editMessageReplyMarkup({ inline_keyboard: next }); } catch { /* сообщение старое — итог всё равно в ответе */ }
}

/**
 * Сводка, к которой относится напоминание: её клавиатуру запоминаем при
 * нажатии 🔔, чтобы после «Отправить» отметить строку. После перезапуска
 * бота память пуста — тогда просто без отметки
 */
const digests = new Map<string, { chatId: number; messageId: number; keyboard: Kb }>();

export function registerRenewals(rt: BotRuntime) {
  const { bot, cfg } = rt;

  bot.action(/^rn:(.+)$/, async (ctx) => {
    const parts = ctx.match[1].split(":");
    const step = parts[0];
    const from = String(ctx.from?.id ?? "");

    const managerId = await getManagerChatId(cfg.id);
    if (!managerId || from !== managerId) { await answer(ctx, "Это решение принимает менеджер"); return; }
    if (step === "noop") { await answer(ctx, "Уже сделано"); return; }

    const userId = parts[1];
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, firstName: true, lastName: true, telegramId: true, paidUntil: true, tariff: { select: { id: true, title: true, months: true, price: true } } },
    });
    if (!user) { await answer(ctx, "Резидент не найден — возможно, карточку объединили или удалили"); return; }
    const name = `${user.firstName} ${user.lastName ?? ""}`.trim();
    const original = actionRow({ id: user.id, name });

    // ── 🔔 Напомнить: сначала показать текст ──
    if (step === "r") {
      if (!user.paidUntil) { await answer(ctx, "У резидента нет срока членства"); return; }
      if (!user.telegramId) { await answer(ctx, "У резидента нет Telegram — напомните по телефону"); return; }
      const message = ctx.callbackQuery?.message;
      if (message) digests.set(user.id, { chatId: message.chat.id, messageId: message.message_id, keyboard: currentKeyboard(ctx) });
      await answer(ctx);
      await ctx.reply(
        `🔔 <b>Напоминание: ${esc(name)}</b>\n\nУйдёт от бота клуба и появится в «Диалогах»:\n\n<i>${reminderText(user.firstName, user.paidUntil)}</i>`,
        { parse_mode: "HTML", reply_markup: { inline_keyboard: [[
          { text: "📤 Отправить", callback_data: `rn:rs:${user.id}` },
          { text: "Отмена", callback_data: `rn:rx:${user.id}` },
        ]] } }
      );
      return;
    }

    if (step === "rx") {
      await answer(ctx, "Не отправляем");
      try { await ctx.editMessageReplyMarkup(undefined); } catch { /* не беда */ }
      return;
    }

    // ── 📤 Отправить напоминание резиденту ──
    if (step === "rs") {
      if (!user.paidUntil || !user.telegramId) { await answer(ctx, "Нет срока или Telegram"); return; }
      const text = reminderText(user.firstName, user.paidUntil);
      try {
        await ctx.telegram.sendMessage(user.telegramId, `👤 <b>Менеджер:</b>\n\n${text}`, { parse_mode: "HTML" });
      } catch (e) {
        const raw = (e as Error).message ?? "";
        await answer(ctx, /blocked|403/.test(raw) ? "Резидент заблокировал бота — напомните по телефону" : "Telegram не принял сообщение");
        return;
      }
      // В «Диалоги»: менеджер увидит, что напоминали, а ответ резидента придёт туда же
      const staff = await staffByTelegram(from);
      const dialog = await prisma.dialog.findFirst({ where: { userId: user.id }, orderBy: { updatedAt: "desc" }, select: { id: true } })
        ?? await prisma.dialog.create({ data: { userId: user.id, status: "manager", adminId: staff.adminId }, select: { id: true } });
      await prisma.dialogMessage.create({ data: { dialogId: dialog.id, botId: cfg.id, text, fromAdmin: true, fromBot: false } });
      await prisma.dialog.update({ where: { id: dialog.id }, data: { status: "manager", updatedAt: new Date(), ...(staff.adminId ? { adminId: staff.adminId } : {}) } });

      await answer(ctx, "Отправлено");
      const before = ctx.callbackQuery?.message && "text" in ctx.callbackQuery.message ? ctx.callbackQuery.message.text : "";
      try { await ctx.editMessageText(`${esc(before ?? "")}\n\n📤 Отправлено`, { parse_mode: "HTML" }); } catch { /* не беда */ }

      // Отметить строку в сводке: напомнили, но продление ещё не отмечено
      const d = digests.get(user.id);
      if (d) {
        digests.delete(user.id);
        const row: Btn[] = [{ text: `🔔 ${short(name)} — напомнили`, callback_data: noop(user.id) }, original[1]];
        const next = d.keyboard.map(r => (r.some(b => cb(b).includes(user.id)) ? row : r));
        try { await ctx.telegram.editMessageReplyMarkup(d.chatId, d.messageId, undefined, { inline_keyboard: next }); } catch { /* сводка старая — не беда */ }
      }
      return;
    }

    // ── ✅ Продлено: спросить срок ──
    if (step === "p") {
      await answer(ctx, "На сколько продлить?");
      const v = ver(user.paidUntil);
      const t = user.tariff;
      const row: Btn[] = t && t.months > 0
        ? [{ text: `✅ «${t.title}» до ${formatUntil(extendedUntil(user.paidUntil, t.months))}`, callback_data: `rn:pc:${user.id}:t:${v}` }]
        : [1, 3, 6, 12].map(m => ({ text: `${m} мес`, callback_data: `rn:pc:${user.id}:${m}:${v}` }));
      row.push({ text: "✖️", callback_data: `rn:px:${user.id}` });
      await replaceRow(ctx, user.id, row);
      return;
    }

    if (step === "px") {
      await answer(ctx, "Отменили");
      await replaceRow(ctx, user.id, original);
      return;
    }

    // ── Подтвердили срок: продлеваем ──
    if (step === "pc") {
      const [, , term, v] = parts;
      // Срок уже поменяли (в панели или второй кнопкой) — не продлеваем дважды
      if (v !== ver(user.paidUntil)) {
        await answer(ctx, user.paidUntil ? `Срок уже изменили: сейчас до ${formatUntil(user.paidUntil)}` : "Срок уже изменили");
        await replaceRow(ctx, user.id, [{ text: `✅ ${short(name)} — уже до ${user.paidUntil ? formatUntil(user.paidUntil) : "—"}`, callback_data: noop(user.id) }]);
        return;
      }
      const byTariff = term === "t" && user.tariff && user.tariff.months > 0;
      const months = byTariff ? user.tariff!.months : Number(term);
      if (!Number.isInteger(months) || months < 1 || months > 36) { await answer(ctx, "Непонятный срок"); return; }

      const updated = await extendMembership(user.id, {
        months,
        tariffId: byTariff ? user.tariff!.id : null,
        amount: byTariff ? user.tariff!.price : 0,
        note: byTariff ? `Продлено из Telegram по тарифу «${user.tariff!.title}»` : `Продлено из Telegram на ${months} мес.`,
        adminName: (await staffByTelegram(from)).name,
      });
      const until = updated.paidUntil ? formatUntil(updated.paidUntil) : "—";
      await answer(ctx, `Продлено до ${until}`);
      await replaceRow(ctx, user.id, [{ text: `✅ ${short(name)} — до ${until}`, callback_data: noop(user.id) }]);
      return;
    }

    await answer(ctx);
  });
}
