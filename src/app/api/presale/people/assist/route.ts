import { NextRequest, NextResponse } from "next/server";
import { denyUnlessSuperAdmin } from "@/lib/auth";
import { assistPerson, PERSON_FIELDS, type PersonDraft } from "@/lib/presale-assist";

/**
 * Оценка и улучшение карточки резидента для блока «Люди».
 * Ничего не сохраняет — менеджер применяет предложения в форме сам.
 */
export async function POST(req: NextRequest) {
  // Сценарий бота продаж — только супер-админу
  const denied = await denyUnlessSuperAdmin("Сценарий бота");
  if (denied) return denied;

  const body = await req.json().catch(() => ({}));
  const draft: PersonDraft = {
    name: String(body.name ?? "").trim(),
    field: "", role: "", scale: "", competence: "", useful: "",
  };
  for (const f of PERSON_FIELDS) draft[f] = String(body[f] ?? "").trim();

  if (!draft.name && PERSON_FIELDS.every(f => !draft[f])) {
    return NextResponse.json({ error: "Заполните хотя бы имя или одно поле — оценивать пока нечего" }, { status: 400 });
  }

  try {
    return NextResponse.json(await assistPerson(draft));
  } catch (e) {
    console.error("[presale-assist]", (e as Error).message);
    return NextResponse.json({ error: "AI сейчас недоступен — попробуйте ещё раз" }, { status: 502 });
  }
}
