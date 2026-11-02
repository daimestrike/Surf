import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { COLUMNS, loadColumns } from "@/lib/pipeline";

/**
 * Настройки колонок воронки: название и кого оповещать.
 *
 * Набор колонок менять нельзя — он часть логики. Отдаём вместе со значениями
 * по умолчанию, чтобы менеджер видел, что переименовал, и мог вернуть как было.
 */
export async function GET() {
  const sectionDenied = await denyUnlessSection("pipeline");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const columns = await loadColumns();
  return NextResponse.json(
    columns.map(c => {
      const def = COLUMNS.find(d => d.key === c.key)!;
      return {
        key: c.key, label: c.label, defaultLabel: def.label, hint: c.hint, side: c.side,
        notifyResident: c.notifyResident ?? false, notifyStaff: c.notifyStaff ?? false,
        // Вычисляемым колонкам («истекает») бот ничего не пишет — переходов в них нет
        canNotify: c.dropTo !== null,
      };
    })
  );
}

export async function PUT(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("pipeline");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const key = String(body.key ?? "");
  const def = COLUMNS.find(c => c.key === key);
  if (!def) return NextResponse.json({ error: "Неизвестная колонка" }, { status: 400 });

  const current = await prisma.pipelineColumn.findUnique({ where: { key } });
  const label = body.label !== undefined ? String(body.label).trim() || def.label : (current?.label ?? def.label);
  if (label.length > 40) return NextResponse.json({ error: "Слишком длинное название — не влезет в колонку" }, { status: 400 });

  const row = await prisma.pipelineColumn.upsert({
    where: { key },
    update: {
      label,
      ...(typeof body.notifyResident === "boolean" ? { notifyResident: body.notifyResident } : {}),
      ...(typeof body.notifyStaff === "boolean" ? { notifyStaff: body.notifyStaff } : {}),
    },
    create: {
      key, label,
      notifyResident: typeof body.notifyResident === "boolean" ? body.notifyResident : (def.notifyResident ?? false),
      notifyStaff: typeof body.notifyStaff === "boolean" ? body.notifyStaff : (def.notifyStaff ?? false),
    },
  });
  return NextResponse.json(row);
}
