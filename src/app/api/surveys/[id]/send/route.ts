import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { denyUnlessSuperAdmin } from "@/lib/auth";
import { resolveAudience, sendSurvey } from "@/lib/surveys";

/**
 * Отправить опрос. Рассылка идёт в фоне — страница показывает прогресс.
 * Повторный вызов дошлёт тем, кому не дошло (failed) или кто добавился в
 * аудиторию; кому уже ушло — второй раз не получит
 */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await denyUnlessSuperAdmin("Отправка опроса");
  if (denied) return denied;
  const { id } = await params;
  const survey = await prisma.survey.findUnique({ where: { id }, include: { _count: { select: { questions: true } } } });
  if (!survey) return NextResponse.json({ error: "Опрос не найден" }, { status: 404 });
  if (!survey._count.questions) return NextResponse.json({ error: "Добавьте хотя бы один вопрос" }, { status: 400 });
  if (survey.status === "closed") return NextResponse.json({ error: "Приём ответов закрыт — откройте его, чтобы дослать" }, { status: 400 });
  if (survey.status === "sending") return NextResponse.json({ error: "Опрос уже отправляется" }, { status: 409 });
  const audience = await resolveAudience(survey);
  if (!audience.length) return NextResponse.json({ error: "Получателей нет: проверьте аудиторию — у людей должен быть Telegram" }, { status: 400 });

  await prisma.survey.update({ where: { id }, data: { status: "sending" } });
  void sendSurvey(id).catch(async e => {
    console.error("[survey-send]", (e as Error).message);
    await prisma.survey.update({ where: { id }, data: { status: survey.sentAt ? "active" : "draft" } }).catch(() => {});
  });
  return NextResponse.json({ ok: true, count: audience.length });
}
