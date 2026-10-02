/**
 * Загружает контекст для AI из БД.
 */

import { prisma } from "./prisma";
import { formatMsk } from "./msk";
import { seatsLeft, priceLabel } from "./event-input";
import { seatsInclude, takenSeats } from "./seats";
import type { BotContext, EventContext, KnowledgeCategoryContext, KnowledgeLinkContext, MediaAlbumContext } from "./ai";

export async function buildBotContext(userId: string, userName: string, telegramId: string): Promise<BotContext> {
  const [
    registrations,
    upcomingEvents,
    knowledgeCategories,
    knowledgeArticlesWithLinks,
    networkingProfile,
    mediaAlbums,
    me,
  ] = await Promise.all([
    // Мероприятия на которые уже записан
    prisma.eventRegistration.findMany({
      where: { userId, status: { in: ["paid", "pending"] } },
      include: { event: true },
    }),
    // Предстоящие мероприятия доступные в боте
    prisma.event.findMany({
      where: { isActive: true, showInBot: true, date: { gte: new Date() } },
      include: {
        category: true,
        // Гости занимают места наравне с резидентами
        ...seatsInclude,
      },
      orderBy: { date: "asc" },
      take: 10,
    }),
    // Категории базы знаний
    prisma.knowledgeCategory.findMany({
      where: { parentId: null },
      include: { articles: { select: { id: true, title: true }, take: 5 } },
      orderBy: { order: "asc" },
    }),
    // Статьи со ссылками для проактивных подсказок
    prisma.knowledgeArticle.findMany({
      where: { linkUrl: { not: null } },
      select: { title: true, linkUrl: true, category: { select: { name: true } } },
      orderBy: { order: "asc" },
    }),
    // Профиль нетворкинга (после статей)
    prisma.networkingProfile.findUnique({ where: { userId } }),
    // Все фотоальбомы доступные в боте
    prisma.eventPhoto.findMany({
      where: { showInBot: true },
      include: { event: true },
      orderBy: { createdAt: "desc" },
    }),
    // Анкета самого резидента: ассистент отвечает с оглядкой на его дело
    prisma.user.findUnique({ where: { id: userId } }),
  ]);

  const events: EventContext[] = upcomingEvents.map(ev => ({
    id: ev.id,
    title: ev.title,
    date: formatMsk(ev.date, { day: "2-digit", month: "long" }),
    location: ev.location,
    description: ev.description,
    category: ev.category.name,
    // null — мероприятие без ограничения по местам
    spotsLeft: seatsLeft(ev.maxParticipants, takenSeats(ev)),
    isFree: ev.isFree,
    price: ev.price,
    hasPayment: !!ev.paymentLink || !!ev.paymentImage,
    isThisWeek: ev.isThisWeek,
    isThisMonth: ev.isThisMonth,
  }));

  const categories: KnowledgeCategoryContext[] = knowledgeCategories.map(c => ({
    id: c.id,
    name: c.name,
    articles: c.articles.map(a => ({ id: a.id, title: a.title })),
  }));

  const links: KnowledgeLinkContext[] = knowledgeArticlesWithLinks.map(a => ({
    title: a.title,
    category: a.category.name,
    url: a.linkUrl!,
  }));

  // Определяем, посещал ли пользователь мероприятие (оплатил)
  const paidEventIds = new Set(
    registrations.filter(r => r.status === "paid").map(r => r.eventId)
  );

  const albums: MediaAlbumContext[] = mediaAlbums.map(p => ({
    id: p.id,
    eventTitle: p.event.title,
    albumUrl: p.albumUrl,
    attended: paidEventIds.has(p.eventId),
  }));

  return {
    userName,
    telegramId,
    bizField: (me?.bizField ?? "").trim(),
    about: (me?.about ?? "").trim(),
    mmGroup: (me?.mmGroup ?? "").trim(),
    registeredEvents: registrations.map(r => r.event.title),
    upcomingEvents: events,
    knowledgeCategories: categories,
    knowledgeLinks: links,
    hasNetworkingProfile: !!networkingProfile?.wantsMatch,
    mediaAlbums: albums,
  };
}

/**
 * Короткая сводка о мероприятиях для ответов в группе.
 *
 * В группе нет «текущего резидента», поэтому полный контекст не собрать — но и
 * без данных ассистент отвечал, что расписания у него нет, и начинал выдумывать.
 * Здесь только то, что уместно показать всем в общем чате.
 */
export async function buildEventsDigest(limit = 8): Promise<string> {
  const events = await prisma.event.findMany({
    where: { isActive: true, showInBot: true, date: { gte: new Date() } },
    include: { category: true, ...seatsInclude },
    orderBy: { date: "asc" },
    take: limit,
  });

  if (events.length === 0) return "Ближайших мероприятий сейчас нет.";

  return events.map(ev => {
    const left = seatsLeft(ev.maxParticipants, takenSeats(ev));
    const price = priceLabel(ev);
    return `- "${ev.title}" (${ev.category.name})\n` +
      `  Когда: ${formatMsk(ev.date, { day: "2-digit", month: "long" })}\n` +
      `  Адрес проведения: ${ev.location?.trim() || "не указан"}\n` +
      `  Свободных мест: ${left === null ? "без ограничения" : left}\n` +
      `  Стоимость: ${price}`;
  }).join("\n");
}

/**
 * Загружает историю диалога для передачи в AI.
 */
export async function loadDialogHistory(userId: string, limit = 10) {
  const dialog = await prisma.dialog.findFirst({
    where: { userId },
    include: {
      messages: {
        orderBy: { createdAt: "desc" },
        take: limit,
      },
    },
    orderBy: { updatedAt: "desc" },
  });

  if (!dialog) return { dialogId: null, messages: [] };

  const messages = dialog.messages.reverse()
    .filter(m => !m.fileId)
    .map(m => ({
      role: (m.fromBot || m.fromAdmin ? "assistant" : "user") as "user" | "assistant",
      content: m.text,
    }));

  return { dialogId: dialog.id, messages };
}

/**
 * Сохраняет сообщение в диалог.
 */
export async function saveMessage(params: {
  userId: string;
  dialogId: string | null;
  text: string;
  fromBot: boolean;
  needsManager?: boolean;
  fileId?: string;
  /** Имя скачанной копии файла на диске */
  file?: string;
  fileType?: string;
}): Promise<string> {
  let dialog;

  if (params.dialogId) {
    // Обновляем статус только если явно нужен менеджер.
    // Статусы "manager" и "needs_manager" сбрасывает только менеджер вручную —
    // новые сообщения пользователя или AI их не перезаписывают.
    dialog = await prisma.dialog.update({
      where: { id: params.dialogId },
      data: {
        ...(params.needsManager ? { status: "needs_manager" } : {}),
        updatedAt: new Date(),
      },
    });
  } else {
    dialog = await prisma.dialog.create({
      data: {
        userId: params.userId,
        status: params.needsManager ? "needs_manager" : "bot",
      },
    });
  }

  await prisma.dialogMessage.create({
    data: {
      dialogId: dialog.id,
      text: params.text,
      fromBot: params.fromBot,
      fromAdmin: false,
      fileId: params.fileId,
      file: params.file,
      fileType: params.fileType,
    },
  });

  return dialog.id;
}
