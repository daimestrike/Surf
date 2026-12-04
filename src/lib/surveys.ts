import { prisma } from "./prisma";
import { sendToTelegram } from "./tg-send";
import { isPaying } from "./resident-state";
import { answeredText, choicesOf, parseOptions, questionMessage, type InlineKeyboard, type QuestionView } from "./survey-core";
import { notifyApp } from "./mobile/notify";

/**
 * Опросы в клубном боте — всё, что работает с базой: кому отправить,
 * отправка первого вопроса и запись ответов. Записью пользуется бот: на
 * нажатие кнопки или текст он вызывает функции отсюда и отправляет то,
 * что они вернули, — следующий вопрос или благодарность.
 */

const SEND_DELAY_MS = 60;

type Q = { id: string; order: number; text: string; kind: string; options: string; allowOther: boolean; optional: boolean };
const view = (q: Q): QuestionView & { id: string } => ({ id: q.id, text: q.text, kind: q.kind, options: parseOptions(q.options), allowOther: q.allowOther, optional: q.optional });

/** Кому отправить опрос: резиденты с Telegram, без дублей */
export async function resolveAudience(survey: { audience: string; audienceRef: string; eventId: string | null }) {
  const base = { telegramId: { not: null }, isDuplicate: false, status: "active", stage: { not: "left" } } as const;
  const select = { id: true, telegramId: true, firstName: true, lastName: true, isStaff: true, stage: true, status: true, paidUntil: true } as const;
  let users: Array<{ id: string; telegramId: string | null; firstName: string; lastName: string | null; isStaff: boolean; stage: string; status: string; paidUntil: Date | null }> = [];

  if (survey.audience === "event") {
    if (!survey.eventId) return [];
    // Участники: подтверждённые записи; кого отметили «не пришёл» — не спрашиваем
    // о мероприятии, на котором их не было. Не отмеченные (null) — получают:
    // «attended != false» в SQL отбросил бы и их, поэтому OR
    const regs = await prisma.eventRegistration.findMany({
      where: { eventId: survey.eventId, status: "paid", OR: [{ attended: null }, { attended: true }], user: base },
      select: { user: { select } },
    });
    users = regs.map(r => r.user);
  } else if (survey.audience === "group") {
    const members = await prisma.groupMembership.findMany({ where: { groupId: survey.audienceRef, to: null, user: base }, select: { user: { select } } });
    users = members.map(m => m.user);
  } else if (survey.audience === "selected") {
    let ids: string[] = [];
    try { ids = JSON.parse(survey.audienceRef || "[]"); } catch { /* пусто */ }
    users = await prisma.user.findMany({ where: { id: { in: ids.map(String) }, ...base }, select });
  } else {
    users = await prisma.user.findMany({ where: { ...base, isStaff: false }, select });
    if (survey.audience === "paying") users = users.filter(u => isPaying(u));
  }
  const seen = new Set<string>();
  return users.filter(u => u.telegramId && !seen.has(u.telegramId) && seen.add(u.telegramId));
}

/**
 * Отправка опроса: каждому — вступление и первый вопрос с кнопками.
 * Идёт в фоне; повторный запуск дошлёт тем, кому ещё не ушло, — никто не
 * получит опрос дважды (SurveyResponse уникален по опросу и Telegram ID)
 */
export async function sendSurvey(surveyId: string): Promise<{ sent: number; failed: number }> {
  const survey = await prisma.survey.findUnique({ where: { id: surveyId }, include: { questions: { orderBy: { order: "asc" } } } });
  if (!survey || !survey.questions.length) return { sent: 0, failed: 0 };
  const audience = await resolveAudience(survey);
  const first = view(survey.questions[0]);
  let sent = 0, failed = 0;

  for (const u of audience) {
    const existing = await prisma.surveyResponse.findUnique({ where: { surveyId_telegramId: { surveyId, telegramId: u.telegramId! } } });
    if (existing && existing.status !== "failed") continue;
    const response = existing ?? await prisma.surveyResponse.create({ data: { surveyId, userId: u.id, telegramId: u.telegramId! } });
    const msg = questionMessage(survey, first, 0, survey.questions.length, response.id, { first: true });
    const r = await sendToTelegram(u.telegramId!, msg.text, survey.botId, msg.keyboard);
    await prisma.surveyResponse.update({
      where: { id: response.id },
      data: r.ok
        ? { status: "sent", sentAt: new Date(), error: "", step: 0, awaitingText: first.kind === "text" }
        : { status: "failed", error: (r.error ?? "не доставлено").slice(0, 300) },
    });
    if (r.ok) sent++; else failed++;
    await new Promise(res => setTimeout(res, SEND_DELAY_MS));
  }
  await prisma.survey.update({ where: { id: surveyId }, data: { status: "active", sentAt: survey.sentAt ?? new Date() } });
  await notifyApp(audience.map(u => u.id), {
    kind: "news",
    title: "Новый опрос клуба",
    body: survey.title,
    link: `survey:${survey.id}`,
    dedupeKey: `survey:${survey.id}`,
  });
  return { sent, failed };
}

// ── Ответы из бота ───────────────────────────────────────────────────────────

export type BotStep =
  | { ok: false; notice: string }
  | {
      ok: true;
      /** Чем заменить сообщение с вопросом: ответ вместо кнопок */
      edit?: string;
      /** Перерисовать только кнопки (галочки в «нескольких») */
      keyboard?: InlineKeyboard;
      /** Что отправить следом: следующий вопрос или спасибо */
      next?: { text: string; keyboard?: InlineKeyboard };
      notice?: string;
    };

async function load(responseId: string, telegramId: string) {
  const response = await prisma.surveyResponse.findUnique({
    where: { id: responseId },
    include: { survey: { include: { questions: { orderBy: { order: "asc" } } } } },
  });
  if (!response || response.telegramId !== telegramId) return null;
  return response;
}

/** Переход к следующему вопросу или благодарность в конце */
async function advance(response: NonNullable<Awaited<ReturnType<typeof load>>>): Promise<{ text: string; keyboard?: InlineKeyboard }> {
  const total = response.survey.questions.length;
  const step = response.step + 1;
  if (step >= total) {
    await prisma.surveyResponse.update({ where: { id: response.id }, data: { step, status: "completed", completedAt: new Date(), awaitingText: false } });
    return { text: response.survey.thanks || "Спасибо за ответы!" };
  }
  const q = view(response.survey.questions[step]);
  await prisma.surveyResponse.update({ where: { id: response.id }, data: { step, status: "started", startedAt: response.startedAt ?? new Date(), awaitingText: q.kind === "text" } });
  const m = questionMessage(response.survey, q, step, total, response.id);
  return { text: m.text, keyboard: m.keyboard };
}

function guard(response: Awaited<ReturnType<typeof load>>, index: number): string | null {
  if (!response) return "Опрос не найден";
  if (response.survey.status === "closed") return "Опрос уже завершён — спасибо!";
  if (response.status === "completed") return "Вы уже прошли этот опрос — спасибо!";
  if (index !== response.step) return "Этот вопрос уже позади";
  return null;
}

/** Нажали кнопку варианта (один вариант или оценка) */
export async function chooseOption(responseId: string, telegramId: string, index: number, option: number): Promise<BotStep> {
  const response = await load(responseId, telegramId);
  const bad = guard(response, index);
  if (bad || !response) return { ok: false, notice: bad ?? "Опрос не найден" };
  const q = view(response.survey.questions[index]);
  const label = choicesOf(q)[option];
  if (label === undefined) return { ok: false, notice: "Такого варианта нет" };
  await prisma.surveyAnswer.deleteMany({ where: { responseId, questionId: q.id } });
  await prisma.surveyAnswer.create({ data: { responseId, questionId: q.id, value: label, optionIndex: option } });
  const total = response.survey.questions.length;
  return { ok: true, edit: answeredText(q.text, index, total, q.kind === "rating" ? `Оценка: ${label}` : label), next: await advance(response) };
}

/** Отметить или снять вариант в вопросе с несколькими ответами */
export async function toggleOption(responseId: string, telegramId: string, index: number, option: number): Promise<BotStep> {
  const response = await load(responseId, telegramId);
  const bad = guard(response, index);
  if (bad || !response) return { ok: false, notice: bad ?? "Опрос не найден" };
  const q = view(response.survey.questions[index]);
  const label = choicesOf(q)[option];
  if (label === undefined) return { ok: false, notice: "Такого варианта нет" };
  const existing = await prisma.surveyAnswer.findFirst({ where: { responseId, questionId: q.id, optionIndex: option } });
  if (existing) await prisma.surveyAnswer.delete({ where: { id: existing.id } });
  else await prisma.surveyAnswer.create({ data: { responseId, questionId: q.id, value: label, optionIndex: option } });
  if (response.status === "sent") await prisma.surveyResponse.update({ where: { id: responseId }, data: { status: "started", startedAt: new Date() } });
  const selected = (await prisma.surveyAnswer.findMany({ where: { responseId, questionId: q.id, optionIndex: { not: null } } })).map(a => a.optionIndex!);
  const m = questionMessage(response.survey, q, index, response.survey.questions.length, responseId, { first: index === 0, selected });
  return { ok: true, keyboard: m.keyboard };
}

/** «Готово» в вопросе с несколькими ответами */
export async function finishMulti(responseId: string, telegramId: string, index: number): Promise<BotStep> {
  const response = await load(responseId, telegramId);
  const bad = guard(response, index);
  if (bad || !response) return { ok: false, notice: bad ?? "Опрос не найден" };
  const q = view(response.survey.questions[index]);
  const picked = await prisma.surveyAnswer.findMany({ where: { responseId, questionId: q.id }, orderBy: { optionIndex: "asc" } });
  if (!picked.length && !q.optional) return { ok: false, notice: "Отметьте хотя бы один вариант" };
  const total = response.survey.questions.length;
  return { ok: true, edit: answeredText(q.text, index, total, picked.map(a => a.value).join(", ") || "пропущено"), next: await advance(response) };
}

/** «Другое» — дальше ждём ответ сообщением */
export async function askOther(responseId: string, telegramId: string, index: number): Promise<BotStep> {
  const response = await load(responseId, telegramId);
  const bad = guard(response, index);
  if (bad || !response) return { ok: false, notice: bad ?? "Опрос не найден" };
  await prisma.surveyResponse.update({ where: { id: responseId }, data: { awaitingText: true } });
  return { ok: true, next: { text: "✍️ Напишите ваш вариант одним сообщением" } };
}

/** «Пропустить» необязательный вопрос */
export async function skipQuestion(responseId: string, telegramId: string, index: number): Promise<BotStep> {
  const response = await load(responseId, telegramId);
  const bad = guard(response, index);
  if (bad || !response) return { ok: false, notice: bad ?? "Опрос не найден" };
  const q = view(response.survey.questions[index]);
  if (!q.optional) return { ok: false, notice: "На этот вопрос нужен ответ" };
  await prisma.surveyAnswer.deleteMany({ where: { responseId, questionId: q.id } });
  return { ok: true, edit: answeredText(q.text, index, response.survey.questions.length, "пропущено"), next: await advance(response) };
}

/**
 * Ответ текстом. Бот спрашивает это до всех остальных обработчиков текста:
 * если опрос ждёт ответ — сообщение уходит в опрос, а не ИИ-ассистенту.
 * null — опрос ничего не ждёт, пусть сообщение обрабатывают как обычно
 */
export async function answerText(telegramId: string, text: string): Promise<BotStep | null> {
  const pending = await prisma.surveyResponse.findFirst({
    where: { telegramId, awaitingText: true, status: { in: ["sent", "started"] }, survey: { status: "active" } },
    orderBy: { sentAt: "desc" },
    select: { id: true },
  });
  if (!pending) return null;
  const response = await load(pending.id, telegramId);
  if (!response) return null;
  const q = view(response.survey.questions[response.step]);
  const value = text.trim().slice(0, 2000);
  if (!value) return { ok: false, notice: "Пустой ответ — напишите пару слов" };
  if (q.kind === "text") await prisma.surveyAnswer.deleteMany({ where: { responseId: response.id, questionId: q.id } });
  else await prisma.surveyAnswer.deleteMany({ where: { responseId: response.id, questionId: q.id, optionIndex: null } });
  await prisma.surveyAnswer.create({ data: { responseId: response.id, questionId: q.id, value, optionIndex: null } });
  return { ok: true, notice: "Записал ✅", next: await advance(response) };
}
