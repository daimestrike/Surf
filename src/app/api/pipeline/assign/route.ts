import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { adminNameOf } from "@/lib/admin-name";
import { assign } from "@/lib/pipeline";

/** Передать заявку или резидента сотруднику */
export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("pipeline");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const kind = body.kind === "user" ? "user" : "lead";
  const id = String(body.id ?? "");
  if (!id) return NextResponse.json({ error: "Не указана карточка" }, { status: 400 });
  const assigneeId = body.assigneeId ? String(body.assigneeId) : null;

  const result = await assign(kind, id, assigneeId, await adminNameOf(session));
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json(result);
}
