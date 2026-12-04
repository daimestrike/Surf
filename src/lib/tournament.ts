import { prisma } from "./prisma";
import { formatMsk } from "./msk";
import { phoneDigits } from "./invite";
import { photoSource } from "./uploads";
import { sendToTelegram, sendPhotoToTelegram, type InlineMarkup, type TgResult } from "./tg-send";
import type { Tournament, TournamentEntry } from "@prisma/client";
import { CATEGORIES, LIMITED_CATEGORIES, STATUS_LABEL, STATUSES, PARTNER_LABEL, DEFAULT_TEXTS, TEXT_KEYS, categoryLabel, type TextKey } from "./tournament-core";

export { CATEGORIES, LIMITED_CATEGORIES, STATUS_LABEL, STATUSES, PARTNER_LABEL, DEFAULT_TEXTS, TEXT_KEYS, categoryLabel, type TextKey };

/**
 * Турнир (по паделу и любой похожий): отдельный бот с модулем «Турнир».
 *
 * Путь участника: афиша и приветствие → ФИО → телефон → предприниматель? →
 * категория → напарник → ракетка → детская тренировка → заявка у организатора.
 * Организатор кнопкой выбирает взнос (резидент или гость) — бот шлёт текст
 * и QR. Участник присылает чек — организатор подтверждает оплату, бот
 * отвечает «ждём вас» со ссылкой на чат.
 *
 * Тексты, суммы, ссылки и QR меняются под каждый турнир в панели («Турниры»).
 * Пустое поле — текст по умолчанию ниже, из описания механики клуба.
 */

export const esc = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const rub = (n: number) => `${n.toLocaleString("ru-RU")} ₽`;

export const tournamentDate = (t: Pick<Tournament, "date" | "place">) =>
  formatMsk(t.date, { day: "numeric", month: "long", year: undefined }) + (t.place ? `, ${t.place}` : "");

/** Текст турнира или по умолчанию, с подстановкой {дата}, {место}, {турнир}, {сумма} */
export function tournamentText(t: Tournament, key: TextKey, vars: { fee?: number } = {}): string {
  const raw = (t[key] as string)?.trim() || DEFAULT_TEXTS[key];
  return raw
    .replace(/\{дата\}/g, tournamentDate(t))
    .replace(/\{место\}/g, t.place)
    .replace(/\{турнир\}/g, t.title)
    .replace(/\{сумма\}/g, vars.fee !== undefined ? rub(vars.fee) : "");
}

/** Турнир для бота: по ссылке ?start=t_<id> или ближайший активный, ещё не прошедший */
export async function currentTournament(id?: string | null, now = new Date()) {
  const notPast = { gte: new Date(now.getTime() - 12 * 3600_000) };
  if (id) {
    const t = await prisma.tournament.findFirst({ where: { id, isActive: true, date: notPast } });
    if (t) return t;
  }
  return prisma.tournament.findFirst({ where: { isActive: true, date: notPast }, orderBy: { date: "asc" } });
}

/** Резидент клуба среди участников: по Telegram, иначе по телефону */
export async function findResident(telegramId: string, digits: string | null) {
  return prisma.user.findFirst({
    where: { status: { not: "blocked" }, OR: [{ telegramId }, ...(digits ? [{ phoneDigits: digits }] : [])] },
    select: { id: true, firstName: true, lastName: true },
  });
}

export function savePhone(raw: string) {
  const digits = phoneDigits(raw);
  return digits && digits.length >= 10 ? { phone: raw.trim(), phoneDigits: digits } : null;
}

const yesNo = (v: boolean | null | undefined) => (v === true ? "да" : v === false ? "нет" : "—");

/** Карточка заявки для организатора — в Telegram */
export function entrySummary(e: TournamentEntry, resident?: { firstName: string; lastName: string | null } | null) {
  return [
    `👤 <b>${esc(e.fullName || e.tgName)}</b>${e.username ? ` @${esc(e.username)}` : ""}`,
    `📱 <code>${esc(e.phone ?? "—")}</code>`,
    resident ? `📇 Резидент клуба: ${esc(`${resident.firstName} ${resident.lastName ?? ""}`.trim())}` : "📇 В базе резидентов не найден",
    `💼 Предприниматель: ${yesNo(e.entrepreneur)}`,
    `🎾 Категория: ${esc(categoryLabel(e))}`,
    `🤝 Напарник: ${esc(e.partner ? PARTNER_LABEL[e.partner] ?? e.partner : "—")}${e.partnerInfo ? ` — ${esc(e.partnerInfo)}` : ""}`,
    `🏓 Своя ракетка: ${yesNo(e.racket)}`,
    `👧 Детская тренировка: ${e.kids === true ? "интересно" : e.kids === false ? "не актуально" : "—"}`,
  ].join("\n");
}

/** Кнопки организатора под новой заявкой */
export function feeKeyboard(t: Tournament, entryId: string): InlineMarkup {
  return {
    inline_keyboard: [[
      { text: `💳 ${rub(t.feeResident)} — резидент`, callback_data: `tf:r:${entryId}` },
      { text: `💳 ${rub(t.feeGuest)} — гость`, callback_data: `tf:g:${entryId}` },
    ]],
  };
}

export function receiptKeyboard(entryId: string): InlineMarkup {
  return {
    inline_keyboard: [[
      { text: "✅ Подтвердить оплату", callback_data: `tp:${entryId}` },
      { text: "↩️ Чек не подходит", callback_data: `tx:${entryId}` },
    ]],
  };
}

export function chatKeyboard(t: Tournament): InlineMarkup | undefined {
  return t.chatUrl ? { inline_keyboard: [[{ text: "💬 Перейти в чат", url: t.chatUrl }]] } : undefined;
}

/** Как отправлять участнику. В боте и в панели — через мост процесса ботов; в тестах — подделка */
export interface TournamentSender {
  text(chatId: string, html: string, markup?: InlineMarkup): Promise<TgResult>;
  photo(chatId: string, image: string, caption: string): Promise<TgResult>;
}

export function bridgeSender(botId: string): TournamentSender {
  return {
    text: (chatId, html, markup) => sendToTelegram(chatId, html, botId, markup),
    photo: async (chatId, image, caption) => {
      const src = photoSource(image);
      if (!src) return sendToTelegram(chatId, caption, botId);
      return sendPhotoToTelegram(chatId, "url" in src ? { url: src.url } : { path: src.source }, caption, botId);
    },
  };
}

export class TournamentError extends Error {}

async function loadEntry(id: string) {
  const entry = await prisma.tournamentEntry.findUnique({ where: { id }, include: { tournament: true } });
  if (!entry) throw new TournamentError("Заявка не найдена");
  return entry;
}

/** Реквизиты: взнос резидента или гостя, текст и QR */
export async function sendRequisites(id: string, kind: "resident" | "guest", send?: TournamentSender) {
  const entry = await loadEntry(id);
  if (["draft", "rejected", "cancelled"].includes(entry.status)) throw new TournamentError("Заявка не подана или закрыта");
  if (entry.status === "paid") throw new TournamentError("Оплата уже подтверждена");
  const t = entry.tournament;
  const fee = kind === "resident" ? t.feeResident : t.feeGuest;
  const qr = kind === "guest" ? t.qrGuest || t.qrResident : t.qrResident;
  const text = esc(tournamentText(t, "paymentText", { fee }));
  const sender = send ?? bridgeSender(entry.botId);
  const res = qr ? await sender.photo(entry.telegramId, qr, text) : await sender.text(entry.telegramId, text);
  if (!res.ok) throw new TournamentError(`Сообщение участнику не дошло: ${res.error ?? "неизвестная ошибка"}`);
  // Чек мог прийти раньше реквизитов — тогда статус «чек получен» не откатываем
  return prisma.tournamentEntry.update({
    where: { id },
    data: { fee, status: entry.status === "receipt" ? "receipt" : "awaiting_payment" },
  });
}

/** Оплата проверена: «ждём вас» и ссылка на чат */
export async function confirmPayment(id: string, send?: TournamentSender) {
  const entry = await loadEntry(id);
  if (entry.status === "paid") return { entry, already: true };
  if (["draft", "rejected", "cancelled"].includes(entry.status)) throw new TournamentError("Заявка не подана или закрыта");
  const sender = send ?? bridgeSender(entry.botId);
  const res = await sender.text(entry.telegramId, esc(tournamentText(entry.tournament, "paidText")), chatKeyboard(entry.tournament));
  const updated = await prisma.tournamentEntry.update({ where: { id }, data: { status: "paid", paidAt: new Date() } });
  return { entry: updated, already: false, notified: res.ok, error: res.error };
}

/** Чек не подходит: просим прислать заново */
export async function rejectReceipt(id: string, send?: TournamentSender) {
  const entry = await loadEntry(id);
  if (entry.status !== "receipt") throw new TournamentError("Сейчас чек не на проверке");
  const sender = send ?? bridgeSender(entry.botId);
  const res = await sender.text(
    entry.telegramId,
    "Не получилось подтвердить оплату по этому чеку. Пожалуйста, проверьте и пришлите чек ещё раз — " +
    "или напишите сюда, если есть вопрос.",
  );
  const updated = await prisma.tournamentEntry.update({ where: { id }, data: { status: "awaiting_payment" } });
  return { entry: updated, notified: res.ok, error: res.error };
}

/** Таблица для Excel: все заявки турнира */
export function entryRows(entries: Array<TournamentEntry & { resident?: string | null }>) {
  return entries.map(e => ({
    "Статус": STATUS_LABEL[e.status] ?? e.status,
    "ФИО": e.fullName || e.tgName,
    "Телефон": e.phone ?? "",
    "Telegram": e.username ? `@${e.username}` : "",
    "Резидент клуба": e.resident ?? "",
    "Предприниматель": yesNo(e.entrepreneur),
    "Категория": categoryLabel(e),
    "Напарник": e.partner ? PARTNER_LABEL[e.partner] ?? e.partner : "",
    "Данные напарника": e.partnerInfo,
    "Своя ракетка": yesNo(e.racket),
    "Детская тренировка": e.kids === true ? "интересно" : e.kids === false ? "нет" : "",
    "Взнос": e.fee ?? "",
    "Заявка подана": e.submittedAt ? formatMsk(e.submittedAt) : "",
    "Оплачено": e.paidAt ? formatMsk(e.paidAt) : "",
    "Причина отказа": e.statusReason,
    "Заметка": e.note,
  }));
}
