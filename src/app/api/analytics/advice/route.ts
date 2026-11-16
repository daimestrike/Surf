import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { denyUnlessSuperAdmin, getSession } from "@/lib/auth";
import { periodFromParams } from "@/lib/analytics-period";
import { closeStale, startAdvice } from "@/lib/finance-advice";

/** Прошлые разборы — свежие сверху */
export async function GET() {
  const denied = await denyUnlessSuperAdmin("Разбор финансов");
  if (denied) return denied;
  await closeStale();
  return NextResponse.json(await prisma.financeAdvice.findMany({ orderBy: { createdAt: "desc" }, take: 20 }));
}

/** Запустить разбор: ?months=… или ?from=&to= — период, { question } — вопрос, можно пустой */
export async function POST(req: NextRequest) {
  const denied = await denyUnlessSuperAdmin("Разбор финансов");
  if (denied) return denied;
  const period = periodFromParams(req.nextUrl.searchParams);
  if ("error" in period) return NextResponse.json({ error: period.error }, { status: 400 });
  const body = await req.json().catch(() => ({}));
  const session = (await getSession())!;
  const admin = await prisma.admin.findUnique({ where: { id: session.id }, select: { name: true } });
  await closeStale();
  const id = await startAdvice(period, String(body.question ?? "").trim(), admin?.name ?? session.email);
  return NextResponse.json({ id }, { status: 202 });
}
