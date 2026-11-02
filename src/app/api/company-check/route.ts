import { denyUnlessSection } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { checkCompany, CompanyCheckError, normalizeInn } from "@/lib/company-check";

/**
 * Проверка юрлица по ИНН и сохранение выписки в карточку заявки или резидента.
 * ИНН берём из тела, если менеджер только что его вписал, иначе — из карточки.
 */
export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const leadId = typeof body.leadId === "string" ? body.leadId : null;
  const userId = typeof body.userId === "string" ? body.userId : null;
  if (!leadId && !userId) return NextResponse.json({ error: "Нужен leadId или userId" }, { status: 400 });

  const card = leadId
    ? await prisma.lead.findUnique({ where: { id: leadId }, select: { inn: true, legalType: true, legalName: true, firstName: true, lastName: true } })
    : await prisma.user.findUnique({ where: { id: userId! }, select: { inn: true, legalType: true, legalName: true, firstName: true, lastName: true } });
  if (!card) return NextResponse.json({ error: "Карточка не найдена" }, { status: 404 });

  const inn = normalizeInn(typeof body.inn === "string" ? body.inn : card.inn);
  if (!inn) return NextResponse.json({ error: "ИНН — 10 цифр у ООО или 12 у ИП" }, { status: 400 });

  try {
    const check = await checkCompany({
      inn,
      legalType: body.legalType ?? card.legalType,
      legalName: body.legalName ?? card.legalName,
      firstName: card.firstName, lastName: card.lastName,
    });
    // Пустые «тип» и «название» берём из реестра: менеджер вписал только ИНН и
    // нажал «Проверить» — заполнять остальное руками следом незачем. Уже
    // заполненное не трогаем, там могла быть сознательная правка
    const data = {
      inn, companyCheck: JSON.stringify(check), companyCheckedAt: new Date(),
      ...(!card.legalType && check.found !== false ? { legalType: inn.length === 12 ? "ip" : "ooo" } : {}),
      ...(!card.legalName && (check.name || check.fullName) ? { legalName: check.name || check.fullName } : {}),
    };
    if (leadId) await prisma.lead.update({ where: { id: leadId }, data });
    else await prisma.user.update({ where: { id: userId! }, data });
    return NextResponse.json(check);
  } catch (e) {
    if (e instanceof CompanyCheckError) return NextResponse.json({ error: e.message }, { status: 502 });
    throw e;
  }
}
