import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { staffSelect, staffRef } from "@/lib/staff";

/**
 * Всё, что клуб знает о человеке, одним запросом — для карточки резидента.
 *
 * Раньше эти данные жили на шести разных страницах: чтобы восстановить контекст
 * перед звонком, менеджер обходил «Резиденты» → «Диалоги» → «Мероприятия» →
 * «Продажи» → «Квантум Кофе». Обычный GET карточки оставлен как был — им
 * пользуются форма и бот, и лишние связи там ни к чему.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sectionDenied = await denyUnlessSection("users");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const user = await prisma.user.findUnique({
    where: { id },
    include: {
      tariff: true,
      assignee: { select: staffSelect },
      memberships: { include: { group: { select: { id: true, name: true, kind: true, city: true } } }, orderBy: { from: "desc" } },
      stageLogs: { orderBy: { createdAt: "desc" }, take: 30 },
      tasks: { orderBy: [{ doneAt: "asc" }, { dueAt: "asc" }], include: { assignee: { select: staffSelect } } },
      networkingProfile: true,
      registrations: { where: session.sections.includes("events") ? {} : { id: "__no_access__" }, include: { event: true }, orderBy: { createdAt: "desc" } },
      payments: { orderBy: { createdAt: "desc" } },
      membershipLogs: { include: { tariff: true }, orderBy: { createdAt: "desc" } },
      leads: { include: { tariff: true }, orderBy: { createdAt: "desc" } },
      coffeeAsA: { include: { b: { select: { id: true, firstName: true, lastName: true } } }, orderBy: { createdAt: "desc" } },
      coffeeAsB: { include: { a: { select: { id: true, firstName: true, lastName: true } } }, orderBy: { createdAt: "desc" } },
      dialogs: {
        orderBy: { updatedAt: "desc" },
        take: 1,
        include: { messages: { orderBy: { createdAt: "desc" }, take: 15 } },
      },
    },
  });
  if (!user) return NextResponse.json({ error: "Резидент не найден" }, { status: 404 });

  // Группы клуба, в которых человек состоит. Связь идёт по Telegram ID:
  // GroupMember пишется снапшотами из бота и знает только его
  const groups = user.telegramId
    ? await (async () => {
        const memberships = await prisma.groupMember.findMany({
          where: { telegramId: user.telegramId!, status: { not: "left" } },
          select: { chatId: true, status: true },
        });
        if (memberships.length === 0) return [];
        const titles = await prisma.telegramGroup.findMany({
          where: { chatId: { in: memberships.map((m) => m.chatId) } },
          select: { chatId: true, title: true },
        });
        const byChat = new Map(titles.map((t) => [t.chatId, t.title]));
        return memberships
          .filter((m) => byChat.has(m.chatId))
          .map((m) => ({ chatId: m.chatId, title: byChat.get(m.chatId)!, status: m.status }));
      })()
    : [];

  // Кофе-пары приходят двумя списками — карточке важен только собеседник
  const coffee = [
    ...user.coffeeAsA.map((m) => ({ ...m, partner: m.b, intro: m.introA })),
    ...user.coffeeAsB.map((m) => ({ ...m, partner: m.a, intro: m.introB })),
  ].sort((x, y) => +new Date(y.createdAt) - +new Date(x.createdAt));

  // Оба списка уже слиты в `coffee` — наружу отдаём только его
  const rest = { ...user, coffeeAsA: undefined, coffeeAsB: undefined, dialogs: undefined,
    memberships: session.sections.includes("club_groups") ? user.memberships : [],
    stageLogs: session.sections.includes("pipeline") ? user.stageLogs : [],
    leads: session.sections.includes("pipeline") ? user.leads : [],
    networkingProfile: session.sections.includes("coffee") ? user.networkingProfile : null,
  };
  const dialog = user.dialogs[0] ?? null;

  // У резидента может быть несколько незакрытых периодов в разных группах.
  const currentGroups = user.memberships.filter(m => m.to === null).map(m => m.group);

  return NextResponse.json({
    ...rest,
    assignee: staffRef(user.assignee),
    tasks: (session.sections.includes("tasks") ? user.tasks : []).map((t) => ({ ...t, assignee: staffRef(t.assignee) })),
    coffee: session.sections.includes("coffee") ? coffee : [],
    groups: session.sections.includes("groups") ? groups : [],
    currentGroups: session.sections.includes("club_groups") ? currentGroups : [],
    currentGroup: session.sections.includes("club_groups") ? currentGroups[0] ?? null : null,
    // Сообщения приходят от новых к старым — в ленте их разворачивает страница
    dialog: session.sections.includes("dialogs") && dialog ? { id: dialog.id, status: dialog.status, messages: dialog.messages } : null,
  });
}
