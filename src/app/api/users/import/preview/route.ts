import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { parseWorkbook, mergeDuplicates } from "@/lib/import-parse";
import { buildPlan } from "@/lib/import-match";

/**
 * Предпросмотр импорта: разобрать файл и показать, что произойдёт.
 *
 * Раньше импорт писал в базу сразу. На рабочей таблице это опасно: там строки-
 * заголовки вперемешку с людьми, повторы и пустые ячейки — и ошибку было бы
 * видно только постфактум, по испорченным карточкам. Здесь ничего не пишем.
 */
export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const form = await req.formData();
  const file = form.get("file") as File | null;
  if (!file) return NextResponse.json({ error: "Файл не найден" }, { status: 400 });

  // Лист можно выбрать: в рабочей книге нужные анкеты лежат не первым листом,
  // и угадывать за менеджера, какой из шести ему нужен, неправильно
  const sheet = String(form.get("sheet") ?? "").trim() || undefined;

  let parsed;
  try {
    parsed = parseWorkbook(await file.arrayBuffer(), sheet);
  } catch (e) {
    return NextResponse.json({ error: `Не удалось прочитать файл: ${(e as Error).message}` }, { status: 400 });
  }

  if (parsed.people.length === 0) {
    return NextResponse.json(
      {
        error: parsed.sheetUsed
          ? `На листе «${parsed.sheetUsed}» не нашли ни одной строки с человеком. Выберите другой лист.`
          : `Лист не найден. В файле: ${parsed.sheetsSeen.join(", ")}`,
        sheetsSeen: parsed.sheetsSeen,
      },
      { status: 400 }
    );
  }

  const { merged, collapsed } = mergeDuplicates(parsed.people);

  const existing = await prisma.user.findMany({
    select: { id: true, firstName: true, lastName: true, telegramId: true, username: true, phoneDigits: true },
  });

  const plan = buildPlan(merged, existing);

  return NextResponse.json({
    ...plan,
    collapsed,
    skipped: parsed.skipped,
    sheetUsed: parsed.sheetUsed,
    sheetsSeen: parsed.sheetsSeen,
    columnMap: parsed.columnMap,
  });
}
