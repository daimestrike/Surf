import { denyUnlessSection, getSession, denyUnlessSuperAdmin } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("knowledge");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const body = await req.json();
  const order = body.order !== undefined && Number.isFinite(parseInt(body.order)) ? parseInt(body.order) : undefined;

  if (body.type === "category") {
    const name = body.name !== undefined ? String(body.name).trim() : undefined;
    if (name !== undefined && !name) return NextResponse.json({ error: "Укажите название раздела" }, { status: 400 });

    const cat = await prisma.knowledgeCategory.update({ where: { id }, data: { name, order } });
    return NextResponse.json(cat);
  }

  if (body.type === "article") {
    const title = body.title !== undefined ? String(body.title).trim() : undefined;
    const content = body.content !== undefined ? String(body.content).trim() : undefined;
    if (title !== undefined && !title) return NextResponse.json({ error: "Укажите заголовок" }, { status: 400 });
    if (content !== undefined && !content) return NextResponse.json({ error: "Укажите содержание" }, { status: 400 });

    // Перенос статьи в другой раздел: раньше categoryId приходил, но игнорировался
    let categoryId: string | undefined;
    if (body.categoryId) {
      const category = await prisma.knowledgeCategory.findUnique({ where: { id: body.categoryId } });
      if (!category) return NextResponse.json({ error: "Раздел не найден" }, { status: 400 });
      categoryId = category.id;
    }

    const article = await prisma.knowledgeArticle.update({
      where: { id },
      data: {
        categoryId,
        title,
        content,
        fileUrl: body.fileUrl,
        linkUrl: body.linkUrl,
        order,
      },
    });
    return NextResponse.json(article);
  }

  return NextResponse.json({ error: "Invalid type" }, { status: 400 });
}

/** Все подразделы раздела на любую глубину, включая его самого */
async function collectSubtree(rootId: string): Promise<string[]> {
  const all = await prisma.knowledgeCategory.findMany({ select: { id: true, parentId: true } });
  const byParent = new Map<string, string[]>();
  for (const c of all) {
    if (!c.parentId) continue;
    if (!byParent.has(c.parentId)) byParent.set(c.parentId, []);
    byParent.get(c.parentId)!.push(c.id);
  }

  const ids: string[] = [];
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop()!;
    if (ids.includes(id)) continue; // страховка от циклической ссылки
    ids.push(id);
    stack.push(...(byParent.get(id) ?? []));
  }
  return ids;
}

/**
 * Удаление раздела или статьи.
 * Раздел удаляется вместе со всем содержимым, но только с явным подтверждением:
 * без флага force возвращаем 409 и состав того, что будет стёрто.
 */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("knowledge");
  if (sectionDenied) return sectionDenied;
  const denied = await denyUnlessSuperAdmin("Удаление разделов и статей");
  if (denied) return denied;

  const { id } = await params;
  const body = await req.json().catch(() => ({}));

  if (body.type === "article") {
    const article = await prisma.knowledgeArticle.findUnique({ where: { id } });
    if (!article) return NextResponse.json({ error: "Статья не найдена" }, { status: 404 });
    await prisma.knowledgeArticle.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  }

  const category = await prisma.knowledgeCategory.findUnique({ where: { id } });
  if (!category) return NextResponse.json({ error: "Раздел не найден" }, { status: 404 });

  const ids = await collectSubtree(id);
  const articleCount = await prisma.knowledgeArticle.count({ where: { categoryId: { in: ids } } });
  const subCategoryCount = ids.length - 1;

  if (!body.force && (articleCount > 0 || subCategoryCount > 0)) {
    return NextResponse.json(
      {
        error: "В разделе есть содержимое",
        contents: { articles: articleCount, subCategories: subCategoryCount, name: category.name },
      },
      { status: 409 }
    );
  }

  // Раньше подразделы не удалялись, а всплывали в корень базы знаний
  await prisma.$transaction([
    prisma.knowledgeArticle.deleteMany({ where: { categoryId: { in: ids } } }),
    // Сначала потомки, потом сам раздел — порядок обратный обходу
    ...ids.slice().reverse().map(cid => prisma.knowledgeCategory.deleteMany({ where: { id: cid } })),
  ]);

  return NextResponse.json({ ok: true, deleted: { articles: articleCount, subCategories: subCategoryCount } });
}
