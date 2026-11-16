import type { Context } from "telegraf";
import { prisma } from "../lib/prisma";
import { moveLead } from "../lib/pipeline";
import { formatUntil } from "../lib/membership";
import { getManagerChatId } from "../lib/notify-manager";
import type { BotRuntime, ManagerKeyboard } from "./types";

/**
 * «Принять в клуб» прямо из уведомления о заявке.
 *
 * Раньше на «Новая заявка» и «Чек на проверку» менеджер шёл в панель, в
 * «Продажи», и человек ждал, пока тот окажется за компьютером. Теперь
 * кнопка под уведомлением делает то же, что «Оплачено» в панели (moveLead →
 * admitLead): карточка резидента, срок по тарифу, внедрение, ссылка в клуб.
 *
 * Чек уже прислали — принимаем по тарифу сразу: менеджер видит чек рядом.
 * Чека нет — спрашиваем, получена ли оплата: можно принять по тарифу или без
 * оплаты (тогда срок членства не записывается).
 *
 * Решает только менеджер этого бота: callback_data легко подделать, а цена
 * ошибки — чужой доступ в клуб.
 */

const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Кнопка под уведомлением о заявке */
export const leadDecisionKeyboard = (leadId: string): ManagerKeyboard => ({
  inline_keyboard: [[{ text: "✅ Принять в клуб", callback_data: `ld:ok:${leadId}` }]],
});

const priceLabel = (t: { price: number; period: string }) =>
  `${t.price.toLocaleString("ru-RU")} ₽${t.period ? " " + t.period : ""}`;

/** Кто нажал: имя сотрудника из панели, если его Telegram привязан к карточке сотрудника */
async function deciderName(telegramId: string): Promise<string> {
  const staff = await prisma.user.findUnique({ where: { telegramId }, select: { id: true, firstName: true, lastName: true } });
  if (staff) {
    const admin = await prisma.admin.findUnique({ where: { staffUserId: staff.id }, select: { name: true } });
    const name = admin?.name || `${staff.firstName} ${staff.lastName ?? ""}`.trim();
    return `${name} (Telegram)`;
  }
  return "Менеджер (Telegram)";
}

/** Дописать итог к уведомлению и убрать кнопки — иначе заявка выглядит нерешённой */
async function finish(ctx: Context, note: string) {
  const message = ctx.callbackQuery?.message;
  const before = message && "text" in message ? message.text : "";
  try {
    await ctx.editMessageText(`${esc(before ?? "")}\n\n${note}`, { parse_mode: "HTML" });
  } catch {
    try { await ctx.reply(note, { parse_mode: "HTML" }); } catch { /* решение принято и без этого */ }
  }
}

const answer = async (ctx: Context, text: string) => {
  try { await ctx.answerCbQuery(text); } catch { /* «часики» не сняли — не беда */ }
};

export function registerLeadDecisions(rt: BotRuntime) {
  const { bot, cfg } = rt;

  bot.action(/^ld:(ok|paid|free|back):(.+)$/, async (ctx) => {
    const step = ctx.match[1];
    const leadId = ctx.match[2];
    const from = String(ctx.from?.id ?? "");

    const managerId = await getManagerChatId(cfg.id);
    if (!managerId || from !== managerId) {
      await answer(ctx, "Это решение принимает менеджер");
      return;
    }

    const lead = await prisma.lead.findUnique({ where: { id: leadId }, include: { tariff: true } });
    if (!lead) { await answer(ctx, "Заявка не найдена"); return; }

    // Уже приняли — в панели или этой же кнопкой раньше
    if (lead.status === "paid") {
      await answer(ctx, "Уже в клубе");
      await finish(ctx, "✅ Уже принят в клуб");
      return;
    }

    if (step === "back") {
      await answer(ctx, "");
      try { await ctx.editMessageReplyMarkup(leadDecisionKeyboard(leadId)); } catch { /* сообщение старое — не беда */ }
      return;
    }

    const hasProof = !!(lead.proofFileId || lead.proofFile);
    const tariff = lead.tariff;

    // Чека нет (или нет тарифа, по которому считать срок) — сначала спросим про оплату
    if (step === "ok" && !(hasProof && tariff)) {
      const rows: ManagerKeyboard["inline_keyboard"] = [];
      if (tariff) rows.push([{ text: `💳 Оплачено: «${tariff.title}», ${priceLabel(tariff)}`, callback_data: `ld:paid:${leadId}` }]);
      rows.push([{ text: tariff ? "Принять без оплаты" : "Принять без оплаты (тариф не выбран)", callback_data: `ld:free:${leadId}` }]);
      rows.push([{ text: "← Назад", callback_data: `ld:back:${leadId}` }]);
      await answer(ctx, "Оплата получена?");
      try { await ctx.editMessageReplyMarkup({ inline_keyboard: rows }); } catch { /* не вышло — менеджер нажмёт ещё раз */ }
      return;
    }

    const noPayment = step === "free";
    if (!noPayment && !tariff) { await answer(ctx, "Тариф не выбран — примите без оплаты или в панели"); return; }

    const res = await moveLead(leadId, "paid", {
      adminName: await deciderName(from),
      noPayment,
      note: noPayment ? "Принят без оплаты из Telegram" : "Принят из Telegram",
    });
    if (!res.ok) { await answer(ctx, res.error ?? "Не вышло"); return; }
    await answer(ctx, "Принят в клуб");

    const lines = [
      noPayment
        ? "✅ <b>Принят в клуб без оплаты</b> — срок членства не записан"
        : `✅ <b>Принят в клуб</b> — оплата по тарифу «${esc(tariff!.title)}»${res.paidUntil ? `, членство до ${esc(formatUntil(res.paidUntil))}` : ""}`,
      res.notified
        ? "Человеку ушла ссылка в клубного бота."
        : `⚠️ Приглашение не дошло: ${esc(res.notifyError ?? "Telegram не принял сообщение")}`,
    ];
    await finish(ctx, lines.join("\n"));
  });
}
