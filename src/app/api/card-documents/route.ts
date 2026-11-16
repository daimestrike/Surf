import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { adminNameOf } from "@/lib/admin-name";
import { storeUpload, defaultTitle, isDocKind, DocumentError, unlinkIfOrphan } from "@/lib/documents";

/**
 * Архив документов карточки.
 *
 * GET ?userId= | ?leadId= — список. У резидента показываем и документы его
 * заявки: договор, подписанный на этапе продаж, остаётся видно и после входа.
 * POST multipart {userId|leadId, kind, title?, note?, file} — загрузка.
 */
export async function GET(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const userId = req.nextUrl.searchParams.get("userId");
  const leadId = req.nextUrl.searchParams.get("leadId");
  if (!userId && !leadId) return NextResponse.json({ error: "Нужен userId или leadId" }, { status: 400 });

  const docs = await prisma.document.findMany({
    where: userId ? { userId } : { leadId: leadId! },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json(docs);
}

export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Ожидается файл" }, { status: 400 });

  const userId = String(form.get("userId") ?? "") || null;
  const leadId = String(form.get("leadId") ?? "") || null;
  const kind = String(form.get("kind") ?? "other");
  const file = form.get("file") as File | null;
  if (!userId && !leadId) return NextResponse.json({ error: "Не указана карточка" }, { status: 400 });
  if (!file || typeof file === "string") return NextResponse.json({ error: "Файл не выбран" }, { status: 400 });
  if (!isDocKind(kind)) return NextResponse.json({ error: "Неизвестный вид документа" }, { status: 400 });

  if (userId && !await prisma.user.findUnique({ where: { id: userId }, select: { id: true } })) {
    return NextResponse.json({ error: "Резидент не найден" }, { status: 404 });
  }
  if (leadId && !await prisma.lead.findUnique({ where: { id: leadId }, select: { id: true } })) {
    return NextResponse.json({ error: "Заявка не найдена" }, { status: 404 });
  }

  try {
    const stored = await storeUpload(file, kind);
    try {
      const doc = await prisma.document.create({
        data: {
          userId, leadId, kind,
          title: String(form.get("title") ?? "").trim().slice(0, 200) || defaultTitle(kind),
          note: String(form.get("note") ?? "").trim().slice(0, 1000),
          file: stored.name, originalName: stored.originalName, size: stored.size,
          uploadedBy: await adminNameOf(session),
        },
      });
      return NextResponse.json(doc, { status: 201 });
    } catch (e) {
      // Запись не создалась — файл на диске никому не принадлежит, убираем
      await unlinkIfOrphan(stored.name);
      throw e;
    }
  } catch (e) {
    if (e instanceof DocumentError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
