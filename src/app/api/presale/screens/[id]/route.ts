import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { denyUnlessSuperAdmin } from "@/lib/auth";
import { emptyToNull } from "@/lib/user-input";
import { REQUESTS, kindInfo, parseButtons, validateButtons, parseOptions, validateOptions, parseShowIf, validateShowIf } from "@/lib/presale-content";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  // Сценарий бота продаж — только супер-админу
  const denied = await denyUnlessSuperAdmin("Сценарий бота");
  if (denied) return denied;

  const { id } = await params;
  const screen = await prisma.presaleScreen.findUnique({ where: { id } });
  if (!screen) return NextResponse.json({ error: "Блок не найден" }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  const data: Prisma.PresaleScreenUpdateInput = {};

  if (body.title !== undefined) {
    // Без названия блок в списке не отличить от соседнего
    data.title = String(body.title).trim() || kindInfo(screen.kind).label;
  }
  if (body.text !== undefined) data.text = String(body.text ?? "");
  if (body.buttonLabel !== undefined) data.buttonLabel = String(body.buttonLabel ?? "").trim();
  if (body.imageUrl !== undefined) data.imageUrl = emptyToNull(body.imageUrl);
  if (body.isActive !== undefined) data.isActive = body.isActive === true;

  if (body.options !== undefined) {
    if (!["role", "city", "request"].includes(screen.kind)) {
      return NextResponse.json({ error: "Варианты ответа есть только у вопросов" }, { status: 400 });
    }
    const options = parseOptions(JSON.stringify(body.options ?? []));
    const problem = validateOptions(options);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    // Вариант «к блоку» должен вести на блок этого же бота, и не на себя же
    for (const o of options) {
      if (o.action !== "goto") continue;
      const target = await prisma.presaleScreen.findFirst({ where: { id: o.target, botId: screen.botId } });
      if (!target) return NextResponse.json({ error: `Вариант «${o.label}»: такого блока нет` }, { status: 400 });
      if (target.id === screen.id) return NextResponse.json({ error: `Вариант «${o.label}» ведёт на этот же вопрос` }, { status: 400 });
    }
    data.options = JSON.stringify(options);
  }

  if (body.buttons !== undefined) {
    const buttons = parseButtons(JSON.stringify(body.buttons ?? []));
    const problem = validateButtons(buttons);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    // Кнопка «к блоку» должна вести на блок этого же бота: чужой или удалённый
    // блок отправил бы человека в тупик
    for (const b of buttons) {
      if (b.action !== "goto") continue;
      const target = await prisma.presaleScreen.findFirst({ where: { id: b.target, botId: screen.botId } });
      if (!target) return NextResponse.json({ error: `Кнопка «${b.text}»: такого блока нет` }, { status: 400 });
      if (target.id === screen.id) return NextResponse.json({ error: `Кнопка «${b.text}» ведёт на этот же блок` }, { status: 400 });
    }
    data.buttons = JSON.stringify(buttons);
  }

  if (body.videoNoteId !== undefined) {
    const videoNoteId = emptyToNull(body.videoNoteId);
    // Чужой кружок бот отправить не сможет — проверяем принадлежность сразу
    if (videoNoteId) {
      const owned = await prisma.videoNote.findFirst({ where: { id: videoNoteId, botId: screen.botId } });
      if (!owned) return NextResponse.json({ error: "Выберите кружок этого бота" }, { status: 400 });
    }
    data.videoNoteId = videoNoteId;
  }

  // Ветка: кому показывать блок. null или пустой список — всем
  if (body.showIf !== undefined) {
    const cond = body.showIf ? parseShowIf(JSON.stringify(body.showIf)) : null;
    const screens = await prisma.presaleScreen.findMany({ where: { botId: screen.botId } });
    const problem = validateShowIf(cond, screen, screens);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    data.showIf = cond ? JSON.stringify(cond) : "";
  }

  if (body.answers !== undefined) {
    if (screen.kind !== "request") {
      return NextResponse.json({ error: "Ответы есть только у вопроса о запросе" }, { status: 400 });
    }
    const src = (body.answers ?? {}) as Record<string, unknown>;
    data.answers = JSON.stringify(
      Object.fromEntries(REQUESTS.map(r => [r.key, String(src[r.key] ?? "")]))
    );
  }

  return NextResponse.json(await prisma.presaleScreen.update({ where: { id }, data }));
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  // Сценарий бота продаж — только супер-админу
  const denied = await denyUnlessSuperAdmin("Сценарий бота");
  if (denied) return denied;

  const { id } = await params;
  const screen = await prisma.presaleScreen.findUnique({ where: { id } });
  if (!screen) return NextResponse.json({ error: "Блок не найден" }, { status: 404 });

  // Кнопки соседних блоков, которые вели сюда, переводим на «следующий»:
  // иначе они молча возвращали бы человека в начало воронки
  const siblings = await prisma.presaleScreen.findMany({ where: { botId: screen.botId, NOT: { id } } });
  for (const s of siblings) {
    const patch: Record<string, string> = {};

    const buttons = parseButtons(s.buttons);
    if (buttons.some(b => b.action === "goto" && b.target === id)) {
      patch.buttons = JSON.stringify(
        buttons.map(b => (b.action === "goto" && b.target === id ? { text: b.text, action: "next" as const } : b))
      );
    }

    const options = parseOptions(s.options);
    if (options.some(o => o.action === "goto" && o.target === id)) {
      patch.options = JSON.stringify(
        options.map(o => (o.action === "goto" && o.target === id ? { ...o, action: "next" as const, target: undefined } : o))
      );
    }

    if (Object.keys(patch).length) await prisma.presaleScreen.update({ where: { id: s.id }, data: patch });
  }

  await prisma.presaleScreen.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
