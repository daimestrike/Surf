import { prisma } from "./prisma";
import { parseOptions, surveyStats } from "./survey-core";

/**
 * Результаты опроса: цифры по каждому вопросу и ответы людей. В анонимном
 * опросе имён нет ни в панели, ни в выгрузке, ни в запросе к ИИ
 */
export async function loadResults(id: string) {
  const survey = await prisma.survey.findUnique({
    where: { id },
    include: {
      questions: { orderBy: { order: "asc" } },
      responses: { include: { answers: { orderBy: { createdAt: "asc" } } }, orderBy: { sentAt: "asc" } },
    },
  });
  if (!survey) return null;
  const users = await prisma.user.findMany({
    where: { id: { in: survey.responses.map(r => r.userId).filter(Boolean) as string[] } },
    select: { id: true, firstName: true, lastName: true },
  });
  const nameOf = new Map(users.map(u => [u.id, `${u.firstName} ${u.lastName ?? ""}`.trim()]));
  const questions = survey.questions.map(q => ({ id: q.id, text: q.text, kind: q.kind, options: parseOptions(q.options), allowOther: q.allowOther, optional: q.optional }));
  const responses = survey.responses.map((r, i) => ({
    id: r.id, status: r.status, userId: survey.anonymous ? null : r.userId,
    who: survey.anonymous ? `Участник ${i + 1}` : nameOf.get(r.userId ?? "") ?? "—",
    sentAt: r.sentAt, completedAt: r.completedAt, error: r.error, answers: r.answers,
  }));
  const event = survey.eventId ? await prisma.event.findUnique({ where: { id: survey.eventId }, select: { id: true, title: true, date: true } }) : null;
  return { survey, event, questions, responses, stats: surveyStats(questions, responses) };
}

/** Ответ человека на вопрос одной строкой — для таблицы и выгрузки */
export function answerLine(answers: Array<{ questionId: string; value: string }>, questionId: string): string {
  return answers.filter(a => a.questionId === questionId).map(a => a.value).join("; ");
}
