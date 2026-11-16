import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { toolByName } from "@/lib/assistant/agent";
import { whoIs } from "@/lib/assistant/who";

/**
 * Выполнить изменение, которое подготовил ассистент, — только по кнопке
 * сотрудника. Значения пришли из карточки и могли быть поправлены, поэтому
 * проверяем их заново: схемой и prepare со свежими данными из базы. Сама
 * запись идёт через API раздела (tools-write.ts) — с его правами и проверками
 */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const who = await whoIs(session);

  const b = await req.json().catch(() => ({}));
  const tool = toolByName(String(b.tool ?? ""));
  if (!tool || tool.kind !== "write") return NextResponse.json({ error: "Неизвестное действие" }, { status: 400 });
  const denied = tool.deny?.(who);
  if (denied) return NextResponse.json({ error: denied }, { status: 403 });

  // «Отменить» под выполненным действием. Данные отката пришли из ответа
  // exec; сам откат идёт через API раздела или с проверкой, что это своё и свежее
  if (b.undo && typeof b.undo === "object") {
    if (!tool.undo) return NextResponse.json({ ok: false, message: "Это действие не отменяется — поправьте вручную в разделе" }, { status: 400 });
    try {
      const result = await tool.undo(b.undo as Record<string, unknown>, who);
      console.log(`[assistant] ${who.email} отменил ${tool.name}: ${result.ok ? "ok" : "ошибка"} — ${result.message}`);
      return NextResponse.json(result, { status: result.ok ? 200 : 400 });
    } catch (e) {
      console.error(`[assistant] откат ${tool.name}:`, e);
      return NextResponse.json({ ok: false, message: "Не получилось отменить — поправьте вручную в разделе" }, { status: 500 });
    }
  }

  const parsed = tool.schema.safeParse(b.values ?? {});
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.map(i => `${i.path.join(".") || "поле"}: ${i.message}`).join("; ") }, { status: 400 });
  }
  const prepared = await tool.prepare(parsed.data, who);
  if (typeof prepared === "string") return NextResponse.json({ error: prepared }, { status: 400 });

  try {
    const result = await tool.exec(prepared.values, who);
    console.log(`[assistant] ${who.email} выполнил ${tool.name}: ${result.ok ? "ok" : "ошибка"} — ${result.message}`);
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  } catch (e) {
    console.error(`[assistant] ${tool.name}:`, e);
    return NextResponse.json({ ok: false, message: "Не получилось выполнить — попробуйте ещё раз или сделайте вручную в разделе" }, { status: 500 });
  }
}
