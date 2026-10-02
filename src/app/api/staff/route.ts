import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { listStaff } from "@/lib/staff";

/** Сотрудники клуба для выбора ответственного или куратора — доступно всем в панели */
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await listStaff());
}
