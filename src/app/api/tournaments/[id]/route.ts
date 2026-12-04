import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { denyUnlessSection, denyUnlessSuperAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { entryRows } from "@/lib/tournament";
import { tournamentData } from "../data";

type Ctx = { params: Promise<{ id: string }> };

/** Турнир с заявками (без незаполненных анкет — их отдельно счётчиком); ?format=xlsx — файл */
export async function GET(req: NextRequest, { params }: Ctx) {
  const denied = await denyUnlessSection("tournaments");
  if (denied) return denied;
  const { id } = await params;
  const t = await prisma.tournament.findUnique({ where: { id } });
  if (!t) return NextResponse.json({ error: "Турнир не найден" }, { status: 404 });
  const all = await prisma.tournamentEntry.findMany({ where: { tournamentId: id }, orderBy: [{ submittedAt: "desc" }, { createdAt: "desc" }] });
  const residentIds = [...new Set(all.map(e => e.residentId).filter((x): x is string => !!x))];
  const residents = new Map((await prisma.user.findMany({ where: { id: { in: residentIds } }, select: { id: true, firstName: true, lastName: true } }))
    .map(u => [u.id, `${u.firstName} ${u.lastName ?? ""}`.trim()]));
  const entries = all.map(e => ({ ...e, resident: e.residentId ? residents.get(e.residentId) ?? null : null }));

  if (req.nextUrl.searchParams.get("format") === "xlsx") {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(entryRows(entries.filter(e => e.status !== "draft"))), "Заявки");
    const name = `турнир_${t.title.replace(/[^а-яёa-z0-9]+/gi, "_")}.xlsx`;
    return new NextResponse(Buffer.from(XLSX.write(wb, { bookType: "xlsx", type: "array" })), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="tournament.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Cache-Control": "no-store",
      },
    });
  }
  return NextResponse.json({ tournament: t, entries }, { headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const denied = await denyUnlessSection("tournaments");
  if (denied) return denied;
  const { id } = await params;
  const data = tournamentData(await req.json().catch(() => ({})), false);
  if ("error" in data) return NextResponse.json({ error: data.error }, { status: 400 });
  const t = await prisma.tournament.update({ where: { id }, data: data as never }).catch(() => null);
  if (!t) return NextResponse.json({ error: "Турнир не найден" }, { status: 404 });
  return NextResponse.json(t);
}

/** Удалить турнир вместе с заявками — только супер-админ */
export async function DELETE(_: NextRequest, { params }: Ctx) {
  const denied = await denyUnlessSection("tournaments");
  if (denied) return denied;
  const superDenied = await denyUnlessSuperAdmin("Удаление турнира");
  if (superDenied) return superDenied;
  const { id } = await params;
  await prisma.tournament.delete({ where: { id } }).catch(() => null);
  return NextResponse.json({ ok: true });
}
