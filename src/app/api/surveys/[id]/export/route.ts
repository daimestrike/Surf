import { NextRequest, NextResponse } from "next/server";
import { denyUnlessSuperAdmin } from "@/lib/auth";
import { answerLine, loadResults } from "@/lib/survey-results";

const STATUS: Record<string, string> = { sent: "получил", started: "начал", completed: "прошёл", failed: "не доставлено" };
const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

/** Ответы в CSV — открывается в Excel; разделитель «;», как ждёт русский Excel */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await denyUnlessSuperAdmin("Опросы");
  if (denied) return denied;
  const { id } = await params;
  const r = await loadResults(id);
  if (!r) return NextResponse.json({ error: "Опрос не найден" }, { status: 404 });
  const day = (d: Date | null) => (d ? d.toLocaleString("ru-RU", { timeZone: "Europe/Moscow" }) : "");
  const rows = [
    ["Кто", "Статус", "Отправлено", "Прошёл", ...r.questions.map((q, i) => `${i + 1}. ${q.text}`)],
    ...r.responses.map(p => [p.who, STATUS[p.status] ?? p.status, day(p.sentAt), day(p.completedAt), ...r.questions.map(q => answerLine(p.answers, q.id))]),
  ];
  const csv = "﻿" + rows.map(row => row.map(cell).join(";")).join("\r\n");
  const name = `опрос-${r.survey.title}`.replace(/[\\/:*?"<>|]+/g, " ").slice(0, 80);
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}.csv`,
    },
  });
}
