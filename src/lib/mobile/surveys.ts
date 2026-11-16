import { prisma } from "@/lib/prisma";
import { isPaying } from "@/lib/resident-state";
import { choicesOf, parseOptions } from "@/lib/survey-core";
import { ApiError } from "./http";
import type { Resident } from "./auth";

/**
 * Опросы в приложении — те же, что рассылает бот, с тем же получателем.
 *
 * Бот задаёт вопросы по одному сообщениями; приложение показывает опрос
 * целиком и присылает ответы разом. Ответы пишутся в те же таблицы и в том же
 * виде (подпись варианта + его номер), поэтому результаты в панели общие.
 * Начал в боте — закончил в приложении: ответ один, по резиденту.
 */

type SurveyRow = { id: string; audience: string; audienceRef: string; eventId: string | null };

/** Тот же отбор, что у рассылки бота, только без требования Telegram */
async function inAudience(s: SurveyRow, u: Resident): Promise<boolean> {
  if (u.status !== "active" || u.isDuplicate || u.stage === "left") return false;
  switch (s.audience) {
    case "event":
      if (!s.eventId) return false;
      return !!(await prisma.eventRegistration.findFirst({
        where: { eventId: s.eventId, userId: u.id, status: "paid", OR: [{ attended: null }, { attended: true }] },
        select: { id: true },
      }));
    case "group":
      return !!(await prisma.groupMembership.findFirst({ where: { groupId: s.audienceRef, userId: u.id, to: null }, select: { id: true } }));
    case "selected": {
      try { return (JSON.parse(s.audienceRef || "[]") as unknown[]).map(String).includes(u.id); } catch { return false; }
    }
    case "paying":
      return !u.isStaff && isPaying(u);
    default:
      return !u.isStaff;
  }
}

async function myResponse(surveyId: string, u: Resident) {
  return (await prisma.surveyResponse.findFirst({ where: { surveyId, userId: u.id } }))
    ?? (u.telegramId ? await prisma.surveyResponse.findUnique({ where: { surveyId_telegramId: { surveyId, telegramId: u.telegramId } } }) : null);
}

/** Открытые опросы этого резидента: новые и начатые — сверху */
export async function listSurveys(u: Resident) {
  const surveys = await prisma.survey.findMany({
    where: { status: "active" },
    include: { _count: { select: { questions: true } } },
    orderBy: { sentAt: "desc" },
  });
  const out = [];
  for (const s of surveys) {
    const response = await myResponse(s.id, u);
    if (!response && !(await inAudience(s, u))) continue;
    out.push({
      id: s.id, title: s.title, intro: s.intro, questions: s._count.questions,
      state: response?.status === "completed" ? "completed" : response?.status === "started" ? "started" : "new",
      anonymous: s.anonymous,
    });
  }
  return out.sort((a, b) => Number(a.state === "completed") - Number(b.state === "completed"));
}

export async function surveyDetail(u: Resident, id: string) {
  const s = await prisma.survey.findUnique({ where: { id }, include: { questions: { orderBy: { order: "asc" } } } });
  if (!s || s.status === "draft") throw new ApiError(404, "not_found", "Опрос не найден.");
  const response = await myResponse(s.id, u);
  if (!response && !(await inAudience(s, u))) throw new ApiError(404, "not_found", "Опрос не найден.");
  const answers = response ? await prisma.surveyAnswer.findMany({ where: { responseId: response.id } }) : [];
  return {
    id: s.id, title: s.title, intro: s.intro, thanks: s.thanks, anonymous: s.anonymous,
    closed: s.status === "closed",
    completed: response?.status === "completed",
    questions: s.questions.map(q => {
      const mine = answers.filter(a => a.questionId === q.id);
      return {
        id: q.id, text: q.text, kind: q.kind, options: choicesOf({ kind: q.kind, options: parseOptions(q.options) }),
        allowOther: q.allowOther, optional: q.optional,
        // Что уже ответил — в боте или в приложении
        selected: mine.filter(a => a.optionIndex !== null).map(a => a.optionIndex!),
        answerText: mine.find(a => a.optionIndex === null)?.value ?? null,
      };
    }),
  };
}

type AnswerIn = { questionId: string; options?: number[]; text?: string };

export async function submitSurvey(u: Resident, id: string, raw: unknown) {
  const s = await prisma.survey.findUnique({ where: { id }, include: { questions: { orderBy: { order: "asc" } } } });
  if (!s || s.status === "draft") throw new ApiError(404, "not_found", "Опрос не найден.");
  if (s.status === "closed") throw new ApiError(409, "closed", "Опрос уже завершён — спасибо!");
  let response = await myResponse(s.id, u);
  if (!response && !(await inAudience(s, u))) throw new ApiError(404, "not_found", "Опрос не найден.");
  if (response?.status === "completed") throw new ApiError(409, "already", "Вы уже прошли этот опрос — спасибо!");

  const list: AnswerIn[] = Array.isArray(raw) ? (raw as AnswerIn[]) : [];
  const byQ = new Map(list.filter(a => a && typeof a.questionId === "string").map(a => [a.questionId, a]));
  const rows: Array<{ questionId: string; value: string; optionIndex: number | null }> = [];

  for (const q of s.questions) {
    const choices = choicesOf({ kind: q.kind, options: parseOptions(q.options) });
    const a = byQ.get(q.id);
    const picked = [...new Set((a?.options ?? []).filter(n => Number.isInteger(n) && n >= 0 && n < choices.length))];
    const text = typeof a?.text === "string" ? a.text.trim().slice(0, 2000) : "";
    const own = text && (q.kind === "text" || q.allowOther) ? text : "";

    if (q.kind === "multi") picked.forEach(n => rows.push({ questionId: q.id, value: choices[n], optionIndex: n }));
    else if (picked.length) rows.push({ questionId: q.id, value: choices[picked[0]], optionIndex: picked[0] });
    // Свой ответ: свободный вопрос или «Другое» вместо варианта
    if (own && (q.kind === "text" || q.kind === "multi" || !picked.length)) rows.push({ questionId: q.id, value: own, optionIndex: null });

    if (!q.optional && !rows.some(r => r.questionId === q.id)) {
      throw new ApiError(400, "missing", `Ответьте на вопрос: «${q.text.slice(0, 80)}»`);
    }
  }

  const now = new Date();
  response ??= await prisma.surveyResponse.create({
    // Резидент без Telegram отвечает только из приложения — ему своя метка
    data: { surveyId: s.id, userId: u.id, telegramId: u.telegramId ?? `app:${u.id}`, status: "started", startedAt: now },
  });
  await prisma.$transaction([
    prisma.surveyAnswer.deleteMany({ where: { responseId: response.id } }),
    prisma.surveyAnswer.createMany({ data: rows.map(r => ({ ...r, responseId: response!.id })) }),
    // Бот больше не ждёт от человека текст и не покажет следующий вопрос
    prisma.surveyResponse.update({
      where: { id: response.id },
      data: { status: "completed", completedAt: now, startedAt: response.startedAt ?? now, step: s.questions.length, awaitingText: false, userId: u.id },
    }),
  ]);
  return { thanks: s.thanks || "Спасибо за ответы!" };
}
