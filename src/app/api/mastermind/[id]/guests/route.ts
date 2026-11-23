import { denyUnlessSection } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { addMastermindGuest } from "@/lib/mastermind";
import { mastermindError, mastermindSession } from "@/lib/mastermind-api";
import { readFinanceBody } from "@/lib/finance/api";

/** Гость не из клуба: имя, телефон и кто пригласил */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("mastermind");
  if (sectionDenied) return sectionDenied;
  try {
    const session = await mastermindSession(); const { id } = await params;
    const admin = await prisma.admin.findUnique({ where: { id: session.id }, select: { name: true } });
    return Response.json(await addMastermindGuest(id, await readFinanceBody(request), admin?.name || session.email), { status: 201 });
  } catch (error) { return mastermindError(error); }
}
