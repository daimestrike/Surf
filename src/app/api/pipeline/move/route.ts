import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { adminNameOf } from "@/lib/admin-name";
import { moveLead, moveUser } from "@/lib/pipeline";
import { parseDateInput, parseDayInput } from "@/lib/msk";

/** Перетаскивание карточки на доске или кнопка «перевести» в карточке */
export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("pipeline");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const kind = body.kind === "user" ? "user" : "lead";
  const id = String(body.id ?? "");
  const to = String(body.to ?? "");
  if (!id || !to) return NextResponse.json({ error: "Не указаны карточка или стадия" }, { status: 400 });

  const opts = {
    adminName: await adminNameOf(session),
    note: typeof body.note === "string" ? body.note.trim() : undefined,
    reason: typeof body.reason === "string" && body.reason.trim() ? body.reason.trim() : undefined,
    meetingAt: body.meetingAt === undefined ? undefined : parseDateInput(body.meetingAt),
  };
  if (body.meetingAt && !opts.meetingAt) return NextResponse.json({ error: "Некорректная дата встречи" }, { status: 400 });

  // Дата выхода из клуба: можно задним числом, пусто — сегодня
  const leftAt = parseDayInput(body.leftAt);
  if (leftAt === false) return NextResponse.json({ error: "Некорректная дата выхода" }, { status: 400 });

  const result = kind === "user" ? await moveUser(id, to, { ...opts, leftAt: leftAt ?? undefined }) : await moveLead(id, to, opts);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json(result);
}
