import { NextRequest, NextResponse } from "next/server";
import { denyUnlessAnalytics, denyUnlessSuperAdmin, getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  ArchiveError, applyArchive, buildArchivePreview, previewWorkbook, resetArchiveEdit, rollbackArchive, saveArchiveEdit,
} from "@/lib/archive-2025-review";

/**
 * Перенос 2025 года в аналитику.
 * GET — предпросмотр (?format=xlsx — он же в Excel), PATCH — отметка по
 * мероприятию или человеку, POST — перенести или откатить (только супер-админ)
 */

async function actor() {
  const session = await getSession();
  if (!session) return "";
  const admin = await prisma.admin.findUnique({ where: { id: session.id }, select: { name: true } });
  return admin?.name || session.email;
}

function fail(error: unknown) {
  if (error instanceof ArchiveError) return NextResponse.json({ error: error.message }, { status: 400 });
  console.error("[archive-2025]", error);
  return NextResponse.json({ error: "Не получилось — подробности в журнале сервера" }, { status: 500 });
}

export async function GET(req: NextRequest) {
  const denied = await denyUnlessAnalytics();
  if (denied) return denied;
  try {
    const preview = await buildArchivePreview();
    if (req.nextUrl.searchParams.get("format") === "xlsx") {
      return new NextResponse(new Uint8Array(previewWorkbook(preview)), { headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent("Перенос 2025 — предпросмотр.xlsx")}`,
      } });
    }
    // Для выбора резидента вручную: все карточки, включая вышедших
    const residents = await prisma.user.findMany({ where: { isStaff: false, isDuplicate: false },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      select: { id: true, firstName: true, lastName: true, username: true, phone: true, bizField: true, stage: true } });
    return NextResponse.json({ ...preview, residents: residents.map(({ stage, ...r }) => ({ ...r, hint: stage === "left" ? "вышел" : undefined })) });
  } catch (error) { return fail(error); }
}

export async function PATCH(req: NextRequest) {
  const denied = await denyUnlessAnalytics();
  if (denied) return denied;
  try {
    const body = await req.json().catch(() => ({}));
    const kind = body.kind === "person" ? "person" : body.kind === "event" ? "event" : null;
    if (!kind) return NextResponse.json({ error: "Не указано, что меняем" }, { status: 400 });
    if (body.reset) await resetArchiveEdit(kind, String(body.key ?? ""));
    else await saveArchiveEdit(kind, String(body.key ?? ""), body.patch ?? {}, await actor());
    return NextResponse.json({ ok: true });
  } catch (error) { return fail(error); }
}

export async function POST(req: NextRequest) {
  const denied = await denyUnlessSuperAdmin("Перенос в аналитику");
  if (denied) return denied;
  try {
    const body = await req.json().catch(() => ({}));
    if (body.action === "apply") return NextResponse.json({ ok: true, applied: await applyArchive(await actor()) });
    if (body.action === "rollback") return NextResponse.json({ ok: true, rolledBack: await rollbackArchive() });
    return NextResponse.json({ error: "Неизвестное действие" }, { status: 400 });
  } catch (error) { return fail(error); }
}
