import { randomBytes } from "crypto";
import { writeFile } from "fs/promises";
import { prisma } from "@/lib/prisma";
import { isHttpUrl } from "@/lib/user-input";
import { seatsLabel, seatsLeft, priceLabel } from "@/lib/event-input";
import { seatsInclude, takenSeats } from "@/lib/seats";
import { registerForEvent, RegistrationError, type EventRegistrationResult } from "@/lib/event-registration";
import { buildBotContext, loadDialogHistory, saveMessage } from "@/lib/bot-context";
import { processUserMessage } from "@/lib/ai";
import { loadBotAISettings } from "@/lib/bot-ai-settings";
import { wantsHuman } from "@/lib/escalation";
import { fireTrigger } from "@/lib/broadcast-engine";
import { getManagerChatId, recordNotifyResult, explainTelegramError } from "@/lib/notify-manager";
import { sendToTelegram, sendPhotoToTelegram, sendDocumentToTelegram } from "@/lib/tg-send";
import { uploadPath, type UploadKind } from "@/lib/uploads";
import { getMenu } from "@/lib/bot-menu";
import { proposeMatches } from "@/lib/coffee";
import { membershipLabel, membershipState } from "@/lib/membership";
import { parseImages } from "@/lib/broadcast-images";
import { ensureCard } from "./card";
import { ApiError } from "./http";
import type { Resident } from "./auth";

/**
 * Клуб для приложения — те же правила, что у клубного бота (src/bot/club.ts).
 *
 * Бот рисует кнопки и сообщения, приложение — экраны, но решения одни: запись
 * идёт через registerForEvent, диалог — через saveMessage/processUserMessage,
 * менеджер узнаёт о событиях тем же сообщением в Telegram. Тексты уведомлений
 * менеджеру повторяют бота дословно, чтобы в рабочем чате не появилось второго
 * «языка». Следующий шаг (см. требования) — перевести и сам бот на эти функции.
 */

// ─── Общее ───────────────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const fullName = (u: { firstName: string; lastName: string | null }) => `${u.firstName}${u.lastName ? " " + u.lastName : ""}`;

/**
 * Локально в Telegram ничего не шлём: в .env может стоять токен боевого бота,
 * и проверка приложения не должна писать менеджеру и резидентам.
 * MOBILE_NOTIFY_DEV=1 включает отправку и локально.
 */
const quiet = () => process.env.NODE_ENV !== "production" && process.env.MOBILE_NOTIFY_DEV !== "1";

async function clubBot() {
  return prisma.bot.findFirst({ where: { isPrimary: true } });
}

/**
 * Адрес картинки для приложения. Загруженные через панель файлы лежат за
 * админской авторизацией — приложению отдаём их через свой маршрут.
 */
export function mediaUrl(u: string | null | undefined): string | null {
  if (!u) return null;
  if (isHttpUrl(u)) return u;
  if (u.startsWith("/api/payment-image/")) return `/api/mobile/v1/files/payments/${u.slice("/api/payment-image/".length)}`;
  return null;
}

/** Уведомление менеджеру клубного бота — как notifyManager в боте, только из веб-процесса */
export async function notifyManager(text: string, file?: { path: string; kind: "photo" | "document" }) {
  if (quiet()) {
    console.log(`[mobile] (локально, не отправлено) менеджеру: ${text.replace(/<[^>]+>/g, "").replace(/\n+/g, " | ")}`);
    return;
  }
  const bot = await clubBot();
  if (!bot) return;
  const chatId = await getManagerChatId(bot.id);
  if (!chatId) return;
  const result = file?.kind === "photo"
    ? await sendPhotoToTelegram(chatId, { path: file.path }, text, bot.id)
    : file
      ? await sendDocumentToTelegram(chatId, { path: file.path }, text, bot.id)
      : await sendToTelegram(chatId, text, bot.id);
  await recordNotifyResult(bot.id, {
    ok: result.ok,
    error: result.ok ? undefined : explainTelegramError(result.error ?? ""),
    chatId,
  });
}

const who = (u: Resident) =>
  `👤 <b>${esc(fullName(u))}</b>${u.username ? ` @${esc(u.username)}` : ""}\n` +
  `${u.telegramId ? `🆔 TG: <code>${u.telegramId}</code>\n` : ""}📱 Из приложения`;

// ─── Профиль и настройки ─────────────────────────────────────────────────────

export async function profile(u: Resident) {
  const [tariff, groups] = await Promise.all([
    u.tariffId ? prisma.tariff.findUnique({ where: { id: u.tariffId }, select: { title: true } }) : null,
    prisma.groupMembership.findMany({
      where: { userId: u.id, to: null },
      include: { group: { select: { id: true, name: true, kind: true } } },
    }),
  ]);
  return {
    id: u.id,
    firstName: u.firstName,
    lastName: u.lastName,
    phone: u.phone,
    isStaff: u.isStaff,
    tariff: tariff?.title ?? null,
    paidUntil: u.paidUntil?.toISOString() ?? null,
    membership: u.isStaff ? "staff" : membershipState(u.paidUntil),
    membershipLabel: u.isStaff ? "Сотрудник клуба" : membershipLabel(u.paidUntil),
    groups: groups.map(g => ({ id: g.group.id, name: g.group.name, kind: g.group.kind })),
    eventRemindersOff: u.eventRemindersOff,
    hasTelegram: !!u.telegramId,
  };
}

export async function updateSettings(u: Resident, body: Record<string, unknown>) {
  if (typeof body.eventRemindersOff === "boolean") {
    await prisma.user.update({ where: { id: u.id }, data: { eventRemindersOff: body.eventRemindersOff } });
  }
}

/** Разделы главного экрана — та же настройка, что и кнопки меню бота */
export async function appConfig() {
  const bot = await clubBot();
  const menu = bot ? await getMenu(bot.id) : [];
  return {
    clubName: "Квантум",
    sections: menu.filter(i => i.enabled).map(i => ({ key: i.key, label: i.label })),
    managerUsername: null as string | null,
    botUsername: bot?.username || null,
    minVersion: Number(process.env.MOBILE_MIN_VERSION ?? 1),
  };
}

// ─── Мероприятия ─────────────────────────────────────────────────────────────

type EventWithSeats = Awaited<ReturnType<typeof loadEvent>>;

async function loadEvent(id: string) {
  return prisma.event.findUnique({ where: { id }, include: { category: true, ...seatsInclude } });
}

const hasPaymentOf = (e: { isFree: boolean; paymentLink: string | null; paymentImage: string | null }) =>
  !e.isFree && (isHttpUrl(e.paymentLink) || !!e.paymentImage);

function summary(e: NonNullable<EventWithSeats>, myStatus: string | null) {
  const left = seatsLeft(e.maxParticipants, takenSeats(e));
  return {
    id: e.id,
    title: e.title,
    category: e.category.name,
    date: e.date.toISOString(),
    location: e.location,
    imageUrl: mediaUrl(e.imageUrl),
    isFree: e.isFree,
    price: e.price,
    priceLabel: priceLabel(e),
    seatsLeft: left,
    seatsLabel: left !== null && left <= 0 ? "Мест нет" : seatsLabel(e.maxParticipants, takenSeats(e)),
    status: e.status,
    myStatus,
  };
}

export async function listEvents(u: Resident | null, filter: string, category: string) {
  const events = await prisma.event.findMany({
    where: {
      isActive: true, showInBot: true, date: { gte: new Date() },
      ...(filter === "week" ? { isThisWeek: true } : {}),
      ...(filter === "month" ? { isThisMonth: true } : {}),
      ...(category ? { category: { name: { contains: category } } } : {}),
    },
    include: { category: true, ...seatsInclude },
    orderBy: { date: "asc" },
    take: 50,
  });
  const regs = u ? await prisma.eventRegistration.findMany({
    where: { userId: u.id, eventId: { in: events.map(e => e.id) } },
    select: { eventId: true, status: true },
  }) : [];
  const mine = new Map(regs.map(r => [r.eventId, r.status]));
  const categories = [...new Set(events.map(e => e.category.name))];
  return { events: events.map(e => summary(e, mine.get(e.id) ?? null)), categories };
}

/** Гость (u = null) видит карточку целиком, кроме реквизитов оплаты — запись после входа */
export async function eventCard(u: Resident | null, id: string) {
  const e = await loadEvent(id);
  if (!e || !e.isActive || !e.showInBot) throw new ApiError(404, "not_found", "Мероприятие не найдено.");
  const reg = u ? await prisma.eventRegistration.findUnique({ where: { userId_eventId: { userId: u.id, eventId: id } } }) : null;
  const myStatus = reg && ["paid", "pending"].includes(reg.status) ? reg.status : null;
  const left = seatsLeft(e.maxParticipants, takenSeats(e));
  const noSeats = left !== null && left <= 0;
  const hasPayment = hasPaymentOf(e);

  // То же дерево, что у кнопок карточки в боте: что человеку можно сделать сейчас
  let action: "registered" | "awaiting_payment" | "no_seats" | "register_and_pay" | "register" | "closed";
  if (myStatus === "paid") action = "registered";
  else if (myStatus === "pending") action = "awaiting_payment";
  else if (e.date < new Date() || e.status === "cancelled") action = "closed";
  else if (noSeats) action = "no_seats";
  else if (hasPayment) action = "register_and_pay";
  else action = "register";

  return {
    ...summary(e, myStatus),
    description: e.description,
    paymentLink: u && !e.isFree && isHttpUrl(e.paymentLink) ? e.paymentLink : null,
    paymentImageUrl: u && !e.isFree ? mediaUrl(e.paymentImage) : null,
    calendarLink: isHttpUrl(e.calendarLink) ? e.calendarLink : null,
    hasProof: !!reg?.proofFile || !!reg?.proofFileId,
    action,
  };
}

/** Ответ на запись — тексты карточки «Вы записаны / Заявка создана» из бота */
function registrationOutcome(result: EventRegistrationResult) {
  const { event, registration, changed } = result;
  const confirmed = registration.status === "paid";
  const hasPayment = hasPaymentOf(event);
  let title: string, message: string;
  if (confirmed) {
    title = changed ? "Вы записаны" : "Вы уже записаны";
    message = event.isFree ? "Участие бесплатное — платить ничего не нужно. До встречи!" : "Участие подтверждено. Повторная оплата не нужна.";
  } else if (hasPayment) {
    title = changed ? "Заявка создана" : "Ваша заявка ожидает подтверждения";
    message = "Оплатите участие и отправьте чек. Если уже оплатили — повторно платить не нужно.";
  } else {
    title = changed ? "Заявка отправлена" : "Ваша заявка ожидает подтверждения";
    message = "Менеджер подтвердит участие и свяжется с вами.";
  }
  return { status: registration.status, title, message, needsManager: !confirmed && !hasPayment };
}

export async function registerEvent(u: Resident, id: string) {
  let result: EventRegistrationResult;
  try {
    result = await registerForEvent(u.id, id);
  } catch (error) {
    if (error instanceof RegistrationError) throw new ApiError(409, "registration_closed", error.message);
    throw error;
  }
  const outcome = registrationOutcome(result);

  if (result.changed) {
    const { dialogId } = await loadDialogHistory(u.id);
    await saveMessage({
      userId: u.id, dialogId,
      text: `Запись на мероприятие: ${result.event.title}`,
      fromBot: false, needsManager: outcome.needsManager,
    });
    if (u.telegramId && !quiet()) await fireTrigger("on_registration", { telegramId: u.telegramId, firstName: u.firstName }).catch(() => {});
    const paidOrNoPayment = result.registration.status === "paid" || !hasPaymentOf(result.event);
    if (paidOrNoPayment) {
      await notifyManager(
        `${result.registration.status === "paid" ? "✅ Запись на бесплатное мероприятие" : "📝 Заявка на участие"}\n\n` +
        `${who(u)}\n📌 <b>${esc(result.event.title)}</b>\n\n` +
        (result.registration.status === "paid" ? "Резидент уже в списке участников." : "Подтвердите участие в панели."),
      );
    }
  }
  return { ...outcome, event: await eventCard(u, id) };
}

// ─── Файлы ───────────────────────────────────────────────────────────────────

const FILE_TYPES: Record<string, { ext: string; kind: "photo" | "document" | "pdf" }> = {
  "image/jpeg": { ext: "jpg", kind: "photo" },
  "image/png": { ext: "png", kind: "photo" },
  "image/webp": { ext: "webp", kind: "photo" },
  "application/pdf": { ext: "pdf", kind: "pdf" },
};
const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** Кладём присланный файл рядом с теми, что бот скачивает из Telegram */
async function saveUpload(file: File, kind: UploadKind) {
  const type = FILE_TYPES[file.type];
  if (!type) throw new ApiError(415, "bad_file", "Пришлите фото (JPG, PNG) или PDF.");
  if (file.size > MAX_FILE_BYTES) throw new ApiError(413, "too_big", "Файл больше 20 МБ.");
  const fileName = `app-${Date.now()}-${randomBytes(6).toString("hex")}.${type.ext}`;
  const full = uploadPath(fileName, kind);
  if (!full) throw new ApiError(500, "internal", "Не удалось сохранить файл.");
  await writeFile(full, Buffer.from(await file.arrayBuffer()));
  return { fileName, full, kind: type.kind };
}

export async function submitProof(u: Resident, eventId: string, file: File) {
  const reg = await prisma.eventRegistration.findFirst({
    where: { userId: u.id, eventId, status: "pending" },
    include: { event: true },
  });
  if (!reg) throw new ApiError(404, "no_registration", "Не нашёл вашу заявку. Сначала нажмите «Записаться».");

  const saved = await saveUpload(file, "proofs");
  await prisma.eventRegistration.update({
    where: { id: reg.id },
    data: { proofFile: saved.fileName, proofType: saved.kind },
  });
  await prisma.user.update({ where: { id: u.id }, data: { awaitingProofEventId: null } }).catch(() => {});

  await notifyManager(
    `💳 <b>Чек оплаты от резидента</b>\n\n${who(u)}\n📌 Мероприятие: <b>${esc(reg.event.title)}</b>\n\nПодтвердите участие в панели управления.`,
    { path: saved.full, kind: saved.kind === "photo" ? "photo" : "document" },
  );
  return {
    title: "Чек получен",
    message: "Менеджер проверит оплату и подтвердит вашу запись. Мы свяжемся с вами в ближайшее время.",
    event: await eventCard(u, eventId),
  };
}

// ─── База знаний и фото ──────────────────────────────────────────────────────

export async function knowledge(categoryId: string) {
  if (!categoryId) {
    const categories = await prisma.knowledgeCategory.findMany({ where: { parentId: null }, orderBy: { order: "asc" } });
    return { category: null, categories: categories.map(c => ({ id: c.id, name: c.name })), articles: [] };
  }
  const cat = await prisma.knowledgeCategory.findUnique({
    where: { id: categoryId },
    include: { children: { orderBy: { order: "asc" } }, articles: { orderBy: { order: "asc" } } },
  });
  if (!cat) throw new ApiError(404, "not_found", "Раздел не найден.");
  return {
    category: { id: cat.id, name: cat.name, parentId: cat.parentId },
    categories: cat.children.map(c => ({ id: c.id, name: c.name })),
    articles: cat.articles.map(a => ({ id: a.id, title: a.title })),
  };
}

export async function article(id: string) {
  const a = await prisma.knowledgeArticle.findUnique({ where: { id } });
  if (!a) throw new ApiError(404, "not_found", "Статья не найдена.");
  return {
    id: a.id, title: a.title, content: a.content, categoryId: a.categoryId,
    linkUrl: isHttpUrl(a.linkUrl) ? a.linkUrl : null,
    fileUrl: isHttpUrl(a.fileUrl) ? a.fileUrl : null,
  };
}

export async function photos() {
  const list = await prisma.eventPhoto.findMany({
    where: { showInBot: true },
    include: { event: { select: { title: true, date: true } } },
    orderBy: { createdAt: "desc" },
    take: 30,
  });
  return list.map(p => ({
    id: p.id,
    title: p.event.title,
    date: p.event.date.toISOString(),
    coverUrl: mediaUrl(p.coverUrl),
    albumUrl: isHttpUrl(p.albumUrl) ? p.albumUrl : null,
  }));
}

// ─── Квантум Кофе ────────────────────────────────────────────────────────────

export async function coffeeState(u: Resident) {
  if (u.isStaff) return { state: "staff" as const, interest: null, match: null };
  const p = await prisma.networkingProfile.findUnique({ where: { userId: u.id } });
  if (p?.matchedWith) {
    const m = await prisma.user.findUnique({ where: { id: p.matchedWith }, select: { firstName: true, lastName: true, username: true, bizField: true } });
    return {
      state: "matched" as const, interest: p.interest,
      // Код визитки — в приложении пару можно открыть и сохранить в знакомые
      match: m ? { name: fullName(m), username: m.username, field: m.bizField, cardCode: (await ensureCard(p.matchedWith)).code } : null,
    };
  }
  if (p?.wantsMatch) return { state: "waiting" as const, interest: p.interest, match: null };
  return { state: "off" as const, interest: p?.interest ?? null, match: null };
}

/** Подбор в фоне, как в боте: пара уходит менеджеру на подтверждение */
function matchInBackground(userId: string) {
  proposeMatches({ onlyUserId: userId })
    .then(async res => {
      if (res.created === 0) return;
      const p = res.pairs[0];
      await notifyManager(
        `☕ <b>Подобрана пара</b>\n\n<b>${esc(p.aName)}</b> ⟷ <b>${esc(p.bName)}</b>\n\n${esc(p.reason)}\n\n` +
        `Знакомить или отклонить — в панели, раздел «Квантум Кофе».`,
      );
    })
    .catch(e => console.error("[mobile] подбор кофе не удался:", (e as Error).message));
}

export async function coffeeJoin(u: Resident, interestRaw: string) {
  if (u.isStaff) throw new ApiError(403, "staff", "Кофе — для резидентов клуба.");
  const interest = interestRaw.slice(0, 500) || null;
  const before = await prisma.networkingProfile.findUnique({ where: { userId: u.id } });
  const joining = !before?.wantsMatch || !!before?.matchedWith;

  await prisma.networkingProfile.upsert({
    where: { userId: u.id },
    update: { wantsMatch: true, ...(joining ? { matchedWith: null } : {}), ...(interest ? { interest } : {}) },
    create: { userId: u.id, wantsMatch: true, interest },
  });

  if (joining) {
    const { dialogId } = await loadDialogHistory(u.id);
    await saveMessage({ userId: u.id, dialogId, text: "☕ Запрос Квантум Кофе — резидент хочет пару для нетворкинга", fromBot: false, needsManager: true });
    await notifyManager(`☕ <b>Запрос Квантум Кофе</b>\n\n${who(u)}\n\nРезидент хочет участвовать в нетворкинге — свяжитесь с ним!`);
  }
  if (interest) {
    await notifyManager(`☕ <b>Запрос на Квантум Кофе</b>\n\n${who(u)}\n🔎 Ищет: ${esc(interest)}`);
  }
  matchInBackground(u.id);
  return coffeeState(u);
}

export async function coffeeLeave(u: Resident) {
  await prisma.networkingProfile.upsert({
    where: { userId: u.id },
    update: { wantsMatch: false },
    create: { userId: u.id, wantsMatch: false },
  });
  return coffeeState(u);
}

// ─── Диалог с ИИ и менеджером ────────────────────────────────────────────────

function messageView(m: { id: string; text: string; fromBot: boolean; fromAdmin: boolean; file: string | null; fileType: string | null; createdAt: Date }) {
  return {
    id: m.id,
    text: m.text,
    from: m.fromAdmin ? "manager" : m.fromBot ? "bot" : "me",
    fileUrl: m.file ? `/api/mobile/v1/files/dialogs/${m.file}` : null,
    fileType: m.fileType,
    createdAt: m.createdAt.toISOString(),
  };
}

export async function dialogHistory(u: Resident, after: string) {
  const dialog = await prisma.dialog.findFirst({ where: { userId: u.id }, orderBy: { updatedAt: "desc" } });
  if (!dialog) return { status: "bot", messages: [], ...(after ? {} : { suggestions: await startSuggestions(u, "bot") }) };
  const since = after ? new Date(after) : null;
  const messages = await prisma.dialogMessage.findMany({
    where: { dialogId: dialog.id, ...(since && !isNaN(since.getTime()) ? { createdAt: { gt: since } } : {}) },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  const view = { status: dialog.status, messages: messages.reverse().map(messageView) };
  // Первая загрузка чата — сразу предлагаем кнопки по ситуации резидента
  return after ? view : { ...view, suggestions: await startSuggestions(u, dialog.status) };
}

// ─── Кнопки-подсказки в чате ─────────────────────────────────────────────────

/** reply — отправить текст; event — открыть мероприятие; section — раздел приложения; manager — позвать менеджера */
type Suggestion = { label: string; kind: "reply" | "event" | "section" | "manager"; value: string };

const reply = (label: string): Suggestion => ({ label, kind: "reply", value: "" });
const short = (t: string, n = 28) => (t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t);

/** Что предложить, когда чат только открыли: ближайшее мероприятие, оплата, кофе */
async function startSuggestions(u: Resident, status: string): Promise<Suggestion[]> {
  if (status === "manager" || status === "needs_manager") return [];
  const next = await prisma.event.findFirst({
    where: { isActive: true, showInBot: true, date: { gte: new Date() } },
    orderBy: { date: "asc" }, select: { id: true, title: true },
  });
  const unpaid = await prisma.eventRegistration.count({
    where: { userId: u.id, status: "pending", event: { date: { gte: new Date() } } },
  });
  const coffee = u.isStaff ? null : await prisma.networkingProfile.findUnique({ where: { userId: u.id }, select: { wantsMatch: true, matchedWith: true } });
  const out: Suggestion[] = [];
  if (next) out.push({ label: short(next.title), kind: "event", value: next.id });
  out.push(reply("Что на этой неделе?"));
  if (unpaid > 0) out.push(reply("Как оплатить участие?"));
  if (!u.isStaff && !coffee?.wantsMatch && !coffee?.matchedWith) out.push({ label: "Квантум Кофе", kind: "section", value: "coffee" });
  out.push(reply("На что я записан?"));
  return out.slice(0, 5);
}

/** Подсказки после ответа ИИ: кнопки действий по его action и реплики, которые он предложил */
function answerSuggestions(ai: { action?: string; suggestions?: unknown }, events: { id: string; title: string }[], escalate: boolean): Suggestion[] {
  if (escalate) return [];
  const out: Suggestion[] = [];
  // Бот переспросил про запись — ответ «да» одной кнопкой
  if (ai.action === "confirm_event") out.push(reply("Да, запишите"));
  for (const e of events.slice(0, 3)) out.push({ label: short(e.title), kind: "event", value: e.id });
  if (ai.action === "networking") out.push({ label: "Квантум Кофе", kind: "section", value: "coffee" });
  if (ai.action === "show_knowledge") out.push({ label: "База знаний", kind: "section", value: "knowledge" });
  if (ai.action === "show_photos") out.push({ label: "Фотографии", kind: "section", value: "photos" });
  const seen = new Set<string>();
  const texts = Array.isArray(ai.suggestions) ? ai.suggestions : [];
  for (const raw of texts) {
    if (typeof raw !== "string") continue;
    const t = raw.replace(/<[^>]+>/g, "").replace(/["«»]/g, "").replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "").trim();
    if (!t || t.length > 40 || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(reply(t));
    if (seen.size >= 3) break;
  }
  if (out.length === 0) out.push(reply("Что ещё есть в клубе?"), { label: "Позвать менеджера", kind: "manager", value: "" });
  return out.slice(0, 6);
}

/**
 * Сообщение резидента. Логика обработчика текста в боте: пока диалог у
 * менеджера, ИИ молчит; иначе отвечает ИИ, и при необходимости диалог
 * помечается как ждущий менеджера.
 */
export async function dialogSend(u: Resident, text: string) {
  if (!text) throw new ApiError(400, "empty", "Пустое сообщение.");
  const active = await prisma.dialog.findFirst({
    where: { userId: u.id }, orderBy: { updatedAt: "desc" },
  });

  if (active?.status === "manager" || active?.status === "needs_manager") {
    await saveMessage({ userId: u.id, dialogId: active.id, text, fromBot: false, needsManager: active.status === "manager" });
    return { ...(await dialogHistory(u, "")), notice: "Сообщение передано менеджеру — он ответит здесь же." };
  }

  const bot = await clubBot();
  const [{ dialogId, messages: history }, context] = await Promise.all([
    loadDialogHistory(u.id, 6),
    buildBotContext(u.id, u.firstName, u.telegramId ?? ""),
  ]);
  const newDialogId = await saveMessage({ userId: u.id, dialogId, text, fromBot: false });

  let ai;
  try {
    const settings = await loadBotAISettings(bot?.id ?? "", { model: bot?.aiModel ?? "", promptExtra: bot?.aiPromptExtra ?? "" });
    ai = await processUserMessage({ userMessage: text, history, context, ai: settings, suggest: true });
  } catch (err) {
    console.error("[mobile] ИИ не ответил:", err);
    ai = { reply: "Ошибка соединения с AI. Попробуйте позже.", action: "none", needsManager: false } as Awaited<ReturnType<typeof processUserMessage>>;
  }

  let eventIds: string[] = [];
  let shown: { id: string; title: string }[] = [];
  if (ai.action === "show_events") {
    const filter = ai.params?.filter || "all";
    const list = await listEvents(u, filter, ai.params?.category ?? "");
    eventIds = list.events.slice(0, 8).map(e => e.id);
    shown = list.events.slice(0, 3).map(e => ({ id: e.id, title: e.title }));
  }
  // Модель хотела записать, но человек явно не просил — показываем мероприятие,
  // записаться можно кнопкой в его карточке или ответом «Да, запишите»
  if (ai.action === "confirm_event" && ai.params?.eventId) {
    eventIds = [ai.params.eventId];
    shown = [{ id: ai.params.eventId, title: "Открыть мероприятие" }];
  }
  if (ai.action === "register_event" && ai.params?.eventId) {
    try {
      const r = await registerEvent(u, ai.params.eventId);
      ai.reply = `${r.title}\n\n📌 ${r.event.title}\n\n${r.message}`;
      ai.needsManager = r.needsManager;
      eventIds = [ai.params.eventId];
      shown = [{ id: r.event.id, title: "Открыть мероприятие" }];
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      ai.reply = e.message;
      ai.needsManager = false;
    }
  }

  const escalate = ai.needsManager === true || wantsHuman(text);
  // Ответ ИИ приходит в Telegram-HTML; в приложение отдаём чистый текст
  const reply = ai.reply.replace(/<[^>]+>/g, "");
  await saveMessage({ userId: u.id, dialogId: newDialogId, text: reply, fromBot: true, needsManager: escalate });
  if (escalate) {
    await notifyManager(`💬 <b>Диалогу нужен менеджер</b>\n\n${who(u)}\n\nВопрос резидента:\n<i>${esc(text.slice(0, 300))}</i>`);
  }
  return {
    ...(await dialogHistory(u, "")),
    eventIds,
    openKnowledge: ai.action === "show_knowledge",
    suggestions: answerSuggestions(ai, shown, escalate),
  };
}

/**
 * Просьба к менеджеру из приложения: сообщение в диалог (помечен как ждущий
 * ответа, менеджер видит его в «Диалогах») и уведомление в чат менеджеров.
 */
export async function askManager(u: Resident, dialogText: string, notifyText: string) {
  const { dialogId } = await loadDialogHistory(u.id);
  await saveMessage({ userId: u.id, dialogId, text: dialogText, fromBot: false, needsManager: true });
  await notifyManager(`${notifyText}\n\n${who(u)}`);
}

/** Кнопка «Связаться с менеджером» */
export async function callManager(u: Resident) {
  const { dialogId } = await loadDialogHistory(u.id);
  await saveMessage({ userId: u.id, dialogId, text: "📞 Резидент просит связаться с менеджером", fromBot: false, needsManager: true });
  await notifyManager(`📞 <b>Резидент просит связаться</b>\n\n${who(u)}`);
  return { ...(await dialogHistory(u, "")), notice: "Менеджер получил запрос и ответит здесь же." };
}

export async function dialogFile(u: Resident, file: File, caption: string) {
  const saved = await saveUpload(file, "dialogs");
  const { dialogId } = await loadDialogHistory(u.id);
  await saveMessage({
    userId: u.id, dialogId,
    text: caption || (saved.kind === "photo" ? "📷 Фото" : "📎 Файл"),
    fromBot: false, needsManager: true,
    file: saved.fileName, fileType: saved.kind,
  });
  await notifyManager(
    `📎 <b>Файл от резидента</b>\n\n${who(u)}${caption ? `\n💬 ${esc(caption)}` : ""}`,
    { path: saved.full, kind: saved.kind === "photo" ? "photo" : "document" },
  );
  return { ...(await dialogHistory(u, "")), notice: "Файл отправлен менеджеру." };
}

/** Файл диалога отдаём только его владельцу */
export async function ownsDialogFile(u: Resident, fileName: string): Promise<boolean> {
  const m = await prisma.dialogMessage.findFirst({ where: { file: fileName, dialog: { userId: u.id } }, select: { id: true } });
  return !!m;
}

// ─── Лента рассылок ──────────────────────────────────────────────────────────

export async function feed(u: Resident) {
  if (!u.telegramId) return [];
  const logs = await prisma.broadcastLog.findMany({
    where: { telegramId: u.telegramId, status: "sent" },
    include: { broadcast: { select: { id: true, name: true, message: true, images: true } } },
    orderBy: { sentAt: "desc" },
    take: 50,
  });
  return logs.map(l => ({
    id: l.id,
    title: l.broadcast.name,
    text: l.broadcast.message,
    images: parseImages(l.broadcast.images).map(mediaUrl).filter((x): x is string => !!x),
    sentAt: l.sentAt.toISOString(),
  }));
}
