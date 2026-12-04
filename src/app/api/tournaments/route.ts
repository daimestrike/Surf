import { NextRequest, NextResponse } from "next/server";
import { denyUnlessSection } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { tournamentData } from "./data";
import { parseModules } from "@/bot/types";

/** Турниры: список со счётчиками заявок и боты с модулем «Турнир» */
export async function GET() {
  const denied = await denyUnlessSection("tournaments");
  if (denied) return denied;
  const [list, counts, bots] = await Promise.all([
    prisma.tournament.findMany({ orderBy: { date: "desc" } }),
    prisma.tournamentEntry.groupBy({ by: ["tournamentId", "status"], _count: { _all: true } }),
    prisma.bot.findMany({ select: { id: true, username: true, displayName: true, modules: true } }),
  ]);
  const byTournament: Record<string, Record<string, number>> = {};
  for (const c of counts) (byTournament[c.tournamentId] ??= {})[c.status] = c._count._all;
  return NextResponse.json({
    tournaments: list.map(t => ({ ...t, counts: byTournament[t.id] ?? {} })),
    bots: bots.filter(b => parseModules(b.modules).includes("tournament")).map(b => ({ id: b.id, username: b.username, displayName: b.displayName })),
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const denied = await denyUnlessSection("tournaments");
  if (denied) return denied;
  const data = tournamentData(await req.json().catch(() => ({})), true);
  if ("error" in data) return NextResponse.json({ error: data.error }, { status: 400 });
  const t = await prisma.tournament.create({ data: data as never });
  return NextResponse.json(t, { status: 201 });
}
