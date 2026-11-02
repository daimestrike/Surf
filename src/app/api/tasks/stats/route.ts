import { denyUnlessSection, denyUnlessSuperAdmin } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { listStaff } from "@/lib/staff";
import { mskParts } from "@/lib/msk";

/**
 * Статистика задач по сотрудникам — для супер-админа.
 *
 * За период: сколько выполнено, сколько из них в срок, процент выполнения
 * (выполнено из выполненных и ещё открытых), среднее время от постановки
 * до выполнения. Сейчас: открыто и просрочено. И лента — кто, что и когда
 * закрыл. ?days= — период, 7…365
 */
export async function GET(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("tasks");
  if (sectionDenied) return sectionDenied;
  const denied = await denyUnlessSuperAdmin("Статистика задач");
  if (denied) return denied;
  const days = Math.min(365, Math.max(1, Number(req.nextUrl.searchParams.get("days")) || 30));
  const now = new Date();
  const since = new Date(now.getTime() - days * 86_400_000);

  const [staff, tasks] = await Promise.all([
    listStaff(),
    prisma.task.findMany({
      where: { forWhom: "manager", OR: [{ doneAt: null }, { doneAt: { gte: since } }] },
      select: { id: true, title: true, kind: true, assigneeId: true, createdAt: true, dueAt: true, doneAt: true, doneBy: true, priority: true },
    }),
  ]);

  const rows = [...staff.map(s => ({ id: s.id as string | null, name: s.name })), { id: null, name: "Без ответственного" }].map(person => {
    const mine = tasks.filter(t => t.assigneeId === person.id);
    const open = mine.filter(t => !t.doneAt);
    const done = mine.filter(t => t.doneAt);
    const onTime = done.filter(t => !t.dueAt || t.doneAt! <= t.dueAt);
    const hours = done.map(t => (t.doneAt!.getTime() - t.createdAt.getTime()) / 3_600_000);
    return {
      id: person.id, name: person.name,
      open: open.length,
      overdue: open.filter(t => t.dueAt && t.dueAt < now).length,
      urgent: open.filter(t => t.priority === "urgent").length,
      done: done.length,
      onTime: onTime.length,
      late: done.length - onTime.length,
      pctDone: done.length + open.length ? Math.round(done.length / (done.length + open.length) * 100) : null,
      pctOnTime: done.length ? Math.round(onTime.length / done.length * 100) : null,
      avgHours: hours.length ? Math.round(hours.reduce((s, h) => s + h, 0) / hours.length) : null,
      lastDoneAt: done.map(t => t.doneAt!).sort((a, b) => +b - +a)[0] ?? null,
    };
  }).filter(r => r.id !== null || r.open + r.done > 0);

  // Выполнено по дням — для полосок, по МСК
  const dayKey = (d: Date) => { const p = mskParts(d); return `${p.year}-${String(p.month + 1).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`; };
  const byDay = Array.from({ length: Math.min(days, 31) }, (_, i) => {
    const d = new Date(now.getTime() - (Math.min(days, 31) - 1 - i) * 86_400_000);
    const key = dayKey(d);
    return { label: d.toLocaleDateString("ru-RU", { day: "numeric", month: "short", timeZone: "Europe/Moscow" }), value: tasks.filter(t => t.doneAt && dayKey(t.doneAt) === key).length };
  });

  const nameOf = new Map(staff.map(s => [s.id, s.name]));
  const recent = tasks.filter(t => t.doneAt).sort((a, b) => +b.doneAt! - +a.doneAt!).slice(0, 40).map(t => ({
    id: t.id, title: t.title, kind: t.kind, doneAt: t.doneAt, dueAt: t.dueAt,
    assignee: t.assigneeId ? nameOf.get(t.assigneeId) ?? "—" : "Без ответственного",
    doneBy: t.doneBy, late: !!(t.dueAt && t.doneAt! > t.dueAt),
  }));

  const sum = (k: "open" | "overdue" | "done" | "onTime" | "urgent") => rows.reduce((s, r) => s + r[k], 0);
  const totals = {
    open: sum("open"), overdue: sum("overdue"), done: sum("done"), onTime: sum("onTime"), urgent: sum("urgent"),
  };
  return NextResponse.json({
    days, rows, byDay, recent,
    totals: {
      ...totals,
      pctDone: totals.done + totals.open ? Math.round(totals.done / (totals.done + totals.open) * 100) : null,
      pctOnTime: totals.done ? Math.round(totals.onTime / totals.done * 100) : null,
    },
  });
}
