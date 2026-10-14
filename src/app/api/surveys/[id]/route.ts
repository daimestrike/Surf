import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { denyUnlessSuperAdmin } from "@/lib/auth";
import { AUDIENCES, QUESTION_KINDS, parseOptions } from "@/lib/survey-core";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await denyUnlessSuperAdmin("Опросы");
  if (denied) return denied;
  const { id } = await params;
  const survey = await prisma.survey.findUnique({ where: { id }, include: { questions: { orderBy: { order: "asc" } } } });
  if (!survey) return NextResponse.json({ error: "Опрос не найден" }, { status: 404 });
  return NextResponse.json({ ...survey, questions: survey.questions.map(q => ({ ...q, options: parseOptions(q.options) })) });
}

/**
 * Правка опроса. Вопросы меняются целиком и только у черновика: после
 * отправки у них уже есть ответы, и правка перепутала бы результаты.
 * У отправленного можно поменять благодарность и закрыть или открыть приём
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await denyUnlessSuperAdmin("Опросы");
  if (denied) return denied;
  const { id } = await params;
  const survey = await prisma.survey.findUnique({ where: { id }, select: { status: true } });
  if (!survey) return NextResponse.json({ error: "Опрос не найден" }, { status: 404 });
  const b = await req.json().catch(() => ({}));
  const draft = survey.status === "draft";
  const data: Record<string, unknown> = {};

  if (b.status === "closed" || b.status === "active") {
    if (draft) return NextResponse.json({ error: "Черновик ещё не отправлен" }, { status: 400 });
    data.status = b.status;
    data.closedAt = b.status === "closed" ? new Date() : null;
  }
  if (typeof b.thanks === "string") data.thanks = b.thanks.trim().slice(0, 1000);
  if (draft) {
    if (typeof b.title === "string") {
      const title = b.title.trim().slice(0, 120);
      if (!title) return NextResponse.json({ error: "Назовите опрос" }, { status: 400 });
      data.title = title;
    }
    if (typeof b.intro === "string") data.intro = b.intro.trim().slice(0, 1500);
    if (b.eventId !== undefined) data.eventId = b.eventId ? String(b.eventId) : null;
    if (typeof b.audience === "string") {
      if (!AUDIENCES.some(a => a.key === b.audience)) return NextResponse.json({ error: "Неизвестная аудитория" }, { status: 400 });
      data.audience = b.audience;
    }
    if (b.audienceRef !== undefined) data.audienceRef = Array.isArray(b.audienceRef) ? JSON.stringify(b.audienceRef.map(String)) : String(b.audienceRef ?? "");
    if (typeof b.anonymous === "boolean") data.anonymous = b.anonymous;
  } else if (["title", "intro", "eventId", "audience", "audienceRef", "anonymous", "questions"].some(k => b[k] !== undefined)) {
    return NextResponse.json({ error: "Опрос уже отправлен — вопросы и аудиторию менять нельзя, чтобы не перепутать ответы" }, { status: 400 });
  }

  if (draft && Array.isArray(b.questions)) {
    const questions = b.questions.slice(0, 20).map((q: Record<string, unknown>, i: number) => {
      const kind = QUESTION_KINDS.some(k => k.key === q.kind) ? String(q.kind) : "single";
      const options = Array.isArray(q.options) ? q.options.map(o => String(o ?? "").trim().slice(0, 60)).filter(Boolean).slice(0, 12) : [];
      return { order: i, text: String(q.text ?? "").trim().slice(0, 500), kind, options: JSON.stringify(options), allowOther: q.allowOther === true, optional: q.optional === true };
    });
    const bad = questions.findIndex((q: { text: string; kind: string; options: string }) => !q.text || ((q.kind === "single" || q.kind === "multi") && JSON.parse(q.options).length < 2));
    if (bad !== -1) return NextResponse.json({ error: `Вопрос ${bad + 1}: впишите текст и хотя бы два варианта ответа` }, { status: 400 });
    await prisma.$transaction([
      prisma.surveyQuestion.deleteMany({ where: { surveyId: id } }),
      ...questions.map((q: Record<string, unknown>) => prisma.surveyQuestion.create({ data: { ...q, surveyId: id } as never })),
    ]);
  }
  const updated = await prisma.survey.update({ where: { id }, data });
  return NextResponse.json(updated);
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await denyUnlessSuperAdmin("Удаление опроса");
  if (denied) return denied;
  const { id } = await params;
  await prisma.survey.delete({ where: { id } }).catch(() => null);
  return NextResponse.json({ ok: true });
}
