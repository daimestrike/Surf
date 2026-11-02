import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

interface TreeNode {
  id: string; name: string; order: number; parentId: string | null;
  children: TreeNode[];
  articles: { id: string; title: string; content: string; fileUrl: string | null; linkUrl: string | null; order: number; categoryId: string }[];
}

export async function GET() {
  const sectionDenied = await denyUnlessSection("knowledge");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Раньше грузилось ровно два уровня, и разделы глубже просто исчезали из панели,
  // хотя бот их показывает. Собираем дерево целиком, без ограничения по глубине.
  const [categories, articles] = await Promise.all([
    prisma.knowledgeCategory.findMany({ orderBy: [{ order: "asc" }, { createdAt: "asc" }] }),
    prisma.knowledgeArticle.findMany({ orderBy: [{ order: "asc" }, { createdAt: "asc" }] }),
  ]);

  const nodes = new Map<string, TreeNode>();
  for (const c of categories) {
    nodes.set(c.id, { id: c.id, name: c.name, order: c.order, parentId: c.parentId, children: [], articles: [] });
  }
  for (const a of articles) {
    nodes.get(a.categoryId)?.articles.push(a);
  }

  const roots: TreeNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parentId ? nodes.get(node.parentId) : null;
    if (parent) parent.children.push(node);
    else roots.push(node); // в том числе разделы с потерянным родителем
  }

  return NextResponse.json(roots);
}

export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("knowledge");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const order = Number.isFinite(parseInt(body.order)) ? parseInt(body.order) : 0;

  if (body.type === "category") {
    const name = String(body.name ?? "").trim();
    if (!name) return NextResponse.json({ error: "Укажите название раздела" }, { status: 400 });

    if (body.parentId) {
      const parent = await prisma.knowledgeCategory.findUnique({ where: { id: body.parentId } });
      if (!parent) return NextResponse.json({ error: "Родительский раздел не найден" }, { status: 400 });
    }

    const cat = await prisma.knowledgeCategory.create({
      data: { name, parentId: body.parentId || null, order },
    });
    return NextResponse.json(cat, { status: 201 });
  }

  if (body.type === "article") {
    const title = String(body.title ?? "").trim();
    const content = String(body.content ?? "").trim();
    if (!body.categoryId) return NextResponse.json({ error: "Не выбран раздел" }, { status: 400 });
    if (!title) return NextResponse.json({ error: "Укажите заголовок" }, { status: 400 });
    if (!content) return NextResponse.json({ error: "Укажите содержание" }, { status: 400 });

    const category = await prisma.knowledgeCategory.findUnique({ where: { id: body.categoryId } });
    if (!category) return NextResponse.json({ error: "Раздел не найден" }, { status: 400 });

    const article = await prisma.knowledgeArticle.create({
      data: {
        categoryId: body.categoryId,
        title,
        content,
        fileUrl: body.fileUrl || null,
        linkUrl: body.linkUrl || null,
        order,
      },
    });
    return NextResponse.json(article, { status: 201 });
  }

  return NextResponse.json({ error: "Invalid type" }, { status: 400 });
}
