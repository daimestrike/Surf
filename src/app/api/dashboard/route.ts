import { denyUnlessSection, getSession } from "@/lib/auth";
import { canAccessPath } from "@/lib/section-access";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { EXPIRING_SOON_DAYS } from "@/lib/membership";
import { buildInbox } from "@/lib/inbox";
import { taskScope } from "@/lib/tasks";
import { listStaff } from "@/lib/staff";
import { isPaying } from "@/lib/resident-state";
import { mineWhere, visibleWhere } from "@/lib/task-board";
import { upcomingBirthdays } from "@/lib/birthday-list";

export async function GET() {
  const sectionDenied = await denyUnlessSection("dashboard");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const now = new Date();
  // Всё, что считаем «сейчас», — это будущие мероприятия и записи на них.
  // Раньше карточки показывали итог за всю историю клуба, а число мероприятий
  // вообще бралось как длина списка из четырёх штук.
  const upcoming = { isActive: true, status: { not: "cancelled" }, date: { gte: now } };

  // Членство, которое кончается на горизонте двух недель, — и то, что уже
  // кончилось. Это единственный список на дашборде, который прямо про деньги:
  // пропущенное продление никто, кроме панели, не заметит
  const dueBefore = new Date(now.getTime() + (EXPIRING_SOON_DAYS + 1) * 86_400_000);
  const membershipDueWhere = {
    status: "active",
    paidUntil: { not: null, lte: dueBefore },
  } as const;

  const [
    clubUsers,
    upcomingRegistrations,
    upcomingEventsCount,
    upcomingEvents,
    needsManagerDialogs,
    recentRegistrations,
    recentDialogs,
    recentUsers,
    broadcasts,
    leadsWaiting,
    coffeeWaiting,
    membershipDue,
    membershipDueCount,
  ] = await Promise.all([
    // Все, кто сейчас в клубе: без сотрудников, вышедших и дублей. Раньше
    // плитка «Резидентов» считала любую карточку с открытым доступом к боту —
    // вместе с сотрудниками и теми, кто не платит
    prisma.user.findMany({
      where: { isStaff: false, isDuplicate: false, stage: { not: "left" } },
      select: { status: true, stage: true, isStaff: true, telegramId: true, paidUntil: true },
    }),
    prisma.eventRegistration.count({
      where: { status: { in: ["pending", "paid"] }, event: upcoming },
    }),
    prisma.event.count({ where: upcoming }),
    prisma.event.findMany({
      where: upcoming,
      // Гости занимают те же места, что и резиденты: без них дашборд показывал
      // меньшую заполненность, чем лента мероприятий и бот
      include: {
        category: true,
        registrations: { select: { status: true } },
        guests: { select: { status: true } },
      },
      orderBy: { date: "asc" },
      take: 4,
    }),
    prisma.dialog.count({ where: { status: "needs_manager" } }),
    prisma.eventRegistration.findMany({
      where: {
        status: { in: ["pending", "paid"] },
        event: { isActive: true },
      },
      include: { user: true, event: true },
      orderBy: { createdAt: "desc" },
      take: 5,
    }),
    prisma.dialog.findMany({
      include: {
        user: true,
        messages: { orderBy: { createdAt: "desc" }, take: 1 },
      },
      orderBy: { updatedAt: "desc" },
      take: 5,
    }),
    prisma.user.findMany({
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, firstName: true, lastName: true, username: true, telegramId: true, createdAt: true, status: true },
    }),
    prisma.broadcast.findMany({
      orderBy: { createdAt: "desc" },
      take: 3,
      select: { id: true, name: true, status: true, totalSent: true, scheduleType: true, nextRunAt: true, recurringDesc: true },
    }),
    // Требуют решения менеджера прямо сейчас: чек прислан, но не подтверждён
    prisma.lead.count({ where: { status: "proof_sent" } }),
    // Пара подобрана, но знакомство ещё не отправлено
    prisma.coffeeMatch.count({ where: { status: "proposed" } }),
    prisma.user.findMany({
      where: membershipDueWhere,
      orderBy: { paidUntil: "asc" },
      take: 6,
      select: {
        id: true, firstName: true, lastName: true, username: true, phone: true,
        paidUntil: true, tariff: { select: { title: true } },
      },
    }),
    prisma.user.count({ where: membershipDueWhere }),
  ]);

  // Воронка в цифрах: где сейчас люди и что произошло за неделю.
  // Раньше про заявки на дашборде была одна плитка «чеки» — и та почти всегда 0
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const scope = await taskScope(session);
  const weekAhead = new Date(now.getTime() + 7 * 86_400_000);
  const [leadsByStatus, paidWeek, rejectedWeek, newWeek, onboarding, staff, openTasks, expiredCount] = await Promise.all([
    prisma.lead.groupBy({ by: ["status"], _count: { _all: true }, where: { status: { notIn: ["paid", "rejected"] } } }),
    prisma.stageLog.count({ where: { to: "paid", createdAt: { gte: weekAgo } } }),
    prisma.stageLog.count({ where: { to: "rejected", createdAt: { gte: weekAgo } } }),
    prisma.lead.count({ where: { createdAt: { gte: weekAgo } } }),
    prisma.user.count({ where: { status: "active", stage: "onboarding" } }),
    listStaff(),
    // Задачи сотрудников: просроченные, на неделю вперёд и без срока. Свои —
    // всем; «все» — супер-админу, как в разделе «Задачи»
    scope.all || scope.staff
      ? prisma.task.findMany({
          where: {
            forWhom: "manager", doneAt: null,
            AND: [visibleWhere(scope), scope.all ? {} : mineWhere(session, scope), { OR: [{ dueAt: null }, { dueAt: { lte: weekAhead } }] }],
          },
          orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
          take: 40,
          select: {
            id: true, title: true, dueAt: true, priority: true, assigneeId: true, createdById: true,
            user: { select: { id: true, firstName: true, lastName: true } },
            lead: { select: { id: true, firstName: true, lastName: true } },
          },
        })
      : Promise.resolve([]),
    prisma.user.count({ where: { status: "active", isStaff: false, stage: { not: "left" }, paidUntil: { not: null, lt: now } } }),
  ]);

  const stageCount = (...st: string[]) => leadsByStatus.filter(r => st.includes(r.status)).reduce((n, r) => n + r._count._all, 0);
  const pipeline = {
    newWeek,
    inWork: stageCount("new", "contacted"),
    approved: stageCount("approved", "meeting", "verification", "contract"),
    awaitingPayment: stageCount("awaiting_payment", "awaiting_proof", "proof_sent"),
    paidWeek, rejectedWeek, onboarding,
  };

  const staffName = new Map(staff.map(st => [st.id, st.name]));
  const tasks = openTasks.map(t => ({
    id: t.id, title: t.title, dueAt: t.dueAt, priority: t.priority,
    assignee: t.assigneeId ? staffName.get(t.assigneeId) ?? "" : "",
    mine: t.createdById === session.id || (!!scope.staff && t.assigneeId === scope.staff.id),
    about: t.user ? { kind: "user" as const, id: t.user.id, name: `${t.user.firstName} ${t.user.lastName ?? ""}`.trim() }
      : t.lead ? { kind: "lead" as const, id: t.lead.id, name: `${t.lead.firstName} ${t.lead.lastName ?? ""}`.trim() }
      : null,
  }));

  const [admin, inbox] = await Promise.all([
    prisma.admin.findUnique({ where: { id: session.id }, select: { name: true } }),
    buildInbox(now),
  ]);

  const allowed = (key: import("@/lib/section-access").SectionKey) => session.sections.includes(key);
  const birthdays = allowed("users") ? await upcomingBirthdays(14, now) : null;
  return NextResponse.json({
    /** Резиденты — те, у кого членство оплачено на сегодня; остальные — в «всего» */
    payingResidents: allowed("users") ? clubUsers.filter(u => isPaying(u, now)).length : 0,
    clubTotal: allowed("users") ? clubUsers.length : 0,
    upcomingRegistrations: allowed("events") ? upcomingRegistrations : 0,
    upcomingEventsCount: allowed("events") ? upcomingEventsCount : 0,
    upcomingEvents: allowed("events") ? upcomingEvents : [],
    needsManagerDialogs: allowed("dialogs") ? needsManagerDialogs : 0,
    recentRegistrations: allowed("events") ? recentRegistrations : [],
    recentDialogs: allowed("dialogs") ? recentDialogs : [],
    recentUsers: allowed("users") ? recentUsers : [],
    broadcasts: allowed("broadcasts") ? broadcasts : [],
    leadsWaiting: allowed("pipeline") ? leadsWaiting : 0,
    coffeeWaiting: allowed("coffee") ? coffeeWaiting : 0,
    membershipDue: allowed("users") ? membershipDue : [],
    membershipDueCount: allowed("users") ? membershipDueCount : 0,
    birthdays: birthdays?.list ?? [],
    // null — раздел «Резиденты» закрыт: блок не показываем вовсе
    birthdaysKnown: birthdays ? birthdays.withBirthday : null,
    adminName: admin?.name ?? "",
    // Задачи — в своём блоке с галочкой «готово»: во входящих они бы повторялись.
    // Остальное — только из разделов, открытых сотруднику
    inbox: inbox.filter(i => !i.key.startsWith("task:")
      && canAccessPath(i.href ?? (i.card?.kind === "lead" ? "/pipeline" : i.card?.kind === "user" ? "/users" : undefined), session.sections, session.role === "super_admin")),
    pipeline: allowed("pipeline") ? pipeline : {},
    tasks: allowed("tasks") ? tasks : [],
    expiredCount: allowed("users") ? expiredCount : 0,
    staff: scope.all ? staff.map(st => ({ id: st.id, name: st.name })) : [],
    /** Ассистент без привязки — подсказать, а не показывать пустую таблицу */
    taskScope: { all: scope.all, linked: Boolean(scope.staff) },
  });
}
