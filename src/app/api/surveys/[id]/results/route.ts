import { NextRequest, NextResponse } from "next/server";
import { denyUnlessSuperAdmin } from "@/lib/auth";
import { answerLine, loadResults } from "@/lib/survey-results";

/** Аналитика опроса: отклик, распределение ответов, свои ответы, кто как ответил */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await denyUnlessSuperAdmin("Опросы");
  if (denied) return denied;
  const { id } = await params;
  const r = await loadResults(id);
  if (!r) return NextResponse.json({ error: "Опрос не найден" }, { status: 404 });
  return NextResponse.json({
    survey: { id: r.survey.id, title: r.survey.title, status: r.survey.status, anonymous: r.survey.anonymous, sentAt: r.survey.sentAt, aiSummary: r.survey.aiSummary, aiSummaryAt: r.survey.aiSummaryAt },
    event: r.event,
    stats: r.stats,
    questions: r.questions,
    people: r.responses.map(p => ({
      id: p.id, who: p.who, userId: p.userId, status: p.status, sentAt: p.sentAt, completedAt: p.completedAt, error: p.error,
      answers: Object.fromEntries(r.questions.map(q => [q.id, answerLine(p.answers, q.id)])),
    })),
  });
}
