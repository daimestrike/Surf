/**
 * Инструменты чтения: ассистент вызывает их сам, без подтверждения, и видит
 * ответ раньше сотрудника. Отдаём коротко и только то, что видит этот
 * сотрудник в панели: задачи — по его области, аналитика — по флагу.
 */

import { z } from "zod";
import { canAccessPath } from "@/lib/section-access";
import { prisma } from "@/lib/prisma";
import { buildInbox } from "@/lib/inbox";
import { listStaff } from "@/lib/staff";
import { taskScope } from "@/lib/tasks";
import { listBoards, visibleWhere, mineWhere } from "@/lib/task-board";
import { COLUMNS, leadColumn, userColumn, stageLabel } from "@/lib/pipeline";
import { membershipLabel } from "@/lib/membership";
import { formatMsk, mskParts, mskToUtc } from "@/lib/msk";
import { pageByKey } from "./pages";
import { parsePeriod } from "@/lib/attendance-report";
import { attendanceWithChange } from "@/lib/attendance-data";
import { read, type ReadTool, type Who } from "./types";

const name = (u: { firstName: string; lastName?: string | null }) => `${u.firstName} ${u.lastName ?? ""}`.trim();
const when = (d: Date | null | undefined) => (d ? formatMsk(d, { weekday: "short" }) : null);
const day = (d: Date | null | undefined) => (d ? formatMsk(d, { hour: undefined, minute: undefined }) : null);
const cut = (s: string | null | undefined, n = 200) => { const t = (s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n) + "…" : t; };
const columnLabel = (key: string) => COLUMNS.find(c => c.key === key)?.label ?? key;

/**
 * Совпадение без учёта регистра. SQLite в Prisma сравнивает кириллицу с учётом
 * регистра, поэтому «петров» не нашёл бы «Петров» — фильтруем сами: людей в
 * клубе сотни, а не миллионы
 */
function matcher(query: string) {
  const words = query.toLowerCase().replace(/ё/g, "е").split(/\s+/).filter(w => w.length > 0);
  // «Колчину», «Петровой», «завтраку» — ищем и по основе без окончания:
  // сотрудник пишет так, как говорит, а в базе имена в именительном падеже
  const stems = words.map(w => (w.length >= 5 ? [w, w.slice(0, -1), w.slice(0, -2)] : w.length === 4 ? [w, w.slice(0, -1)] : [w]));
  return (...hay: Array<string | null | undefined>) => {
    const text = hay.filter(Boolean).join(" ").toLowerCase().replace(/ё/g, "е");
    return stems.every(forms => forms.some(f => text.includes(f)));
  };
}
const digitsOf = (s: string) => s.replace(/\D/g, "");

const search = read({
  name: "search", sections: "core",
  about: "Найти резидентов, сотрудников, заявки, мероприятия, задачи по имени, фамилии, @нику, телефону, сфере бизнеса или названию",
  args: `{ "query": "Петров" | "логистика" | "+7900…", "kinds"?: ["resident","lead","event","task"] }`,
  schema: z.object({ query: z.string().trim().min(1).max(100), kinds: z.array(z.enum(["resident", "lead", "event", "task"])).optional() }),
  async run({ query, kinds }, who) {
    const scopes = { resident: "users", lead: "pipeline", event: "events", task: "tasks" } as const;
    const want = (k: keyof typeof scopes) => who.sections.includes(scopes[k]) && (!kinds?.length || kinds.includes(k as never));
    const hit = matcher(query.replace(/^@/, ""));
    const digits = digitsOf(query);
    const byPhone = (p: string | null) => digits.length >= 6 && !!p && p.includes(digits);
    const out: Record<string, unknown[]> = {};

    if (want("resident")) {
      const users = await prisma.user.findMany({
        where: { isDuplicate: false },
        select: { id: true, firstName: true, lastName: true, username: true, phoneDigits: true, bizField: true, stage: true, paidUntil: true, isStaff: true, status: true },
        take: 5000,
      });
      out.residents = users
        .filter(u => hit(u.firstName, u.lastName, u.username, u.bizField) || byPhone(u.phoneDigits))
        .slice(0, 8)
        .map(u => ({
          id: u.id, name: name(u), username: u.username ? `@${u.username}` : null,
          who: u.isStaff ? "сотрудник" : "резидент",
          stage: columnLabel(userColumn(u)), membership: u.isStaff ? null : membershipLabel(u.paidUntil),
          bizField: u.bizField, blocked: u.status === "blocked" || undefined,
        }));
    }
    if (want("lead")) {
      const leads = await prisma.lead.findMany({
        where: { userId: null },
        select: { id: true, firstName: true, lastName: true, username: true, phoneDigits: true, status: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 5000,
      });
      out.leads = leads
        .filter(l => hit(l.firstName, l.lastName, l.username) || byPhone(l.phoneDigits))
        .slice(0, 8)
        .map(l => ({ id: l.id, name: name(l), username: l.username ? `@${l.username}` : null, stage: stageLabel(l.status), since: day(l.createdAt) }));
    }
    if (want("event")) {
      const events = await prisma.event.findMany({ select: { id: true, title: true, date: true, isActive: true }, orderBy: { date: "desc" }, take: 2000 });
      out.events = events.filter(e => hit(e.title)).slice(0, 8).map(e => ({ id: e.id, title: e.title, date: when(e.date), past: e.date < new Date() || undefined, archived: !e.isActive || undefined }));
    }
    if (want("task")) {
      const scope = await taskScope(who);
      const tasks = await prisma.task.findMany({
        where: { forWhom: "manager", ...visibleWhere(scope) },
        select: { id: true, title: true, dueAt: true, doneAt: true },
        orderBy: { createdAt: "desc" }, take: 3000,
      });
      out.tasks = tasks.filter(t => hit(t.title)).slice(0, 8).map(t => ({ id: t.id, title: t.title, due: when(t.dueAt), done: !!t.doneAt || undefined }));
    }
    return out;
  },
});

const getPerson = read({
  name: "get_person", sections: "core",
  about: "Карточка резидента (kind=user) или заявки (kind=lead): стадия, членство, контакты, анкета, группы, записи, открытые задачи",
  args: `{ "kind": "user" | "lead", "id": "…" }`,
  schema: z.object({ kind: z.enum(["user", "lead"]), id: z.string().min(1) }),
  async run({ kind, id }, who) {
    if (!who.sections.includes(kind === "user" ? "users" : "pipeline")) return { error: "Доступ к карточке закрыт" };
    const openTasks = (where: object) => prisma.task.findMany({ where: { ...where, doneAt: null, forWhom: "manager" }, select: { id: true, title: true, dueAt: true }, orderBy: { dueAt: "asc" }, take: 5 });
    if (kind === "user") {
      const u = await prisma.user.findUnique({
        where: { id },
        include: {
          tariff: { select: { title: true } }, assignee: { select: { firstName: true, lastName: true } },
          memberships: { where: { to: null }, include: { group: { select: { name: true } } } },
          registrations: { where: { event: { date: { gte: new Date(Date.now() - 30 * 86_400_000) } } }, include: { event: { select: { id: true, title: true, date: true } } }, take: 10 },
        },
      });
      if (!u) return { error: "Резидент не найден" };
      return {
        id: u.id, kind: "user", name: name(u), who: u.isStaff ? "сотрудник" : u.isModerator ? "модератор" : "резидент",
        username: u.username ? `@${u.username}` : null, phone: u.phone, telegramConnected: !!u.telegramId,
        stage: columnLabel(userColumn(u)), membership: u.isStaff ? null : membershipLabel(u.paidUntil), tariff: u.tariff?.title ?? null,
        assignee: u.assignee ? name(u.assignee) : "общий менеджер", joinedAt: day(u.joinedAt), status: u.status,
        bizField: u.bizField, bizDescription: cut(u.bizDescription), about: cut(u.about), notes: cut(u.notes), internalNote: cut(u.internalNote),
        groups: (who.sections.includes("club_groups") ? u.memberships : []).map(m => m.group.name),
        events: (who.sections.includes("events") ? u.registrations : []).map(r => ({ id: r.event.id, title: r.event.title, date: when(r.event.date), status: r.status, attended: r.attended })),
        openTasks: (who.sections.includes("tasks") ? await openTasks({ userId: u.id }) : []).map(t => ({ id: t.id, title: t.title, due: when(t.dueAt) })),
      };
    }
    const l = await prisma.lead.findUnique({
      where: { id },
      include: { tariff: { select: { title: true } }, assignee: { select: { firstName: true, lastName: true } }, targetGroup: { select: { name: true } } },
    });
    if (!l) return { error: "Заявка не найдена" };
    return {
      id: l.id, kind: "lead", name: name(l), username: l.username ? `@${l.username}` : null, phone: l.phone,
      stage: stageLabel(l.status), column: leadColumn(l.status), tariff: l.tariff?.title ?? null,
      assignee: l.assignee ? name(l.assignee) : "общий менеджер", source: l.source, request: l.request, city: l.city, role: l.role,
      meetingAt: when(l.meetingAt), verified: l.verified, legalType: l.legalType, inn: l.inn, targetGroup: l.targetGroup?.name ?? null,
      notes: cut(l.notes), createdAt: day(l.createdAt), residentId: l.userId,
      openTasks: (who.sections.includes("tasks") ? await openTasks({ leadId: l.id }) : []).map(t => ({ id: t.id, title: t.title, due: when(t.dueAt) })),
    };
  },
});

const today = read({
  name: "today", sections: ["dashboard", "tasks", "pipeline"],
  about: "Что горит сегодня — те же входящие, что на странице «Сегодня»: просрочки, чеки, истекающие членства, встречи",
  args: "{}",
  schema: z.object({}),
  async run(_, who) {
    const items = (await buildInbox()).filter(i => canAccessPath(i.href ?? (i.card?.kind === "lead" ? "/pipeline" : i.card?.kind === "user" ? "/users" : undefined), who.sections, who.superAdmin));
    return items.slice(0, 20).map(i => ({ tone: i.tone, title: i.title, sub: i.sub, card: i.card ? `${i.card.kind}:${i.card.id}` : undefined, href: i.href }));
  },
});

const listTasks = read({
  name: "list_tasks", sections: ["tasks", "dashboard"],
  about: "Список задач: мои или все (все — только супер-админу), открытые, просроченные, на сегодня, на неделю, выполненные; можно по человеку",
  args: `{ "who"?: "mine" | "all", "status"?: "open" | "overdue" | "today" | "week" | "done", "personId"?: "id резидента или заявки", "limit"?: 20 }`,
  schema: z.object({
    who: z.enum(["mine", "all"]).default("mine"),
    status: z.enum(["open", "overdue", "today", "week", "done"]).default("open"),
    personId: z.string().optional(),
    limit: z.number().int().min(1).max(50).default(20),
  }),
  async run({ who: whose, status, personId, limit }, who) {
    const scope = await taskScope(who);
    const now = new Date();
    const p = mskParts(now);
    const endOfToday = mskToUtc(p.year, p.month, p.day, 23, 59);
    const due: Record<string, object> = {
      open: { doneAt: null },
      overdue: { doneAt: null, dueAt: { lt: now } },
      today: { doneAt: null, dueAt: { lte: endOfToday } },
      week: { doneAt: null, dueAt: { lte: new Date(endOfToday.getTime() + 6 * 86_400_000) } },
      done: { doneAt: { not: null } },
    };
    const tasks = await prisma.task.findMany({
      where: {
        forWhom: "manager",
        ...due[status],
        ...(personId ? { OR: [{ userId: personId }, { leadId: personId }] } : {}),
        AND: [visibleWhere(scope), whose === "mine" || !scope.all ? mineWhere(who, scope) : {}],
      },
      include: { assignee: { select: { firstName: true, lastName: true } }, user: { select: { id: true, firstName: true, lastName: true } }, lead: { select: { id: true, firstName: true, lastName: true } } },
      orderBy: status === "done" ? { doneAt: "desc" } : [{ dueAt: "asc" }, { createdAt: "desc" }],
      take: limit,
    });
    return {
      scope: scope.all ? "супер-админ: видит все задачи" : scope.staff ? `задачи сотрудника ${scope.staff.name}` : "аккаунт не привязан к сотруднику — задач не видно",
      tasks: tasks.map(t => ({
        id: t.id, title: t.title, due: when(t.dueAt), overdue: !t.doneAt && t.dueAt && t.dueAt < now ? true : undefined,
        priority: t.priority, assignee: t.assignee ? name(t.assignee) : null,
        about: t.user ? `user:${t.user.id} ${name(t.user)}` : t.lead ? `lead:${t.lead.id} ${name(t.lead)}` : null,
        doneAt: when(t.doneAt),
      })),
    };
  },
});

const getTask = read({
  name: "get_task", sections: ["tasks"],
  about: "Задача целиком: описание, срок, ответственный, человек, последние комментарии",
  args: `{ "id": "…" }`,
  schema: z.object({ id: z.string().min(1) }),
  async run({ id }, who) {
    const scope = await taskScope(who);
    const t = await prisma.task.findFirst({
      where: { id, ...visibleWhere(scope) },
      include: {
        assignee: { select: { firstName: true, lastName: true } }, user: { select: { id: true, firstName: true, lastName: true } }, lead: { select: { id: true, firstName: true, lastName: true } },
        comments: { orderBy: { createdAt: "desc" }, take: 5 },
      },
    });
    if (!t) return { error: "Задача не найдена или недоступна" };
    return {
      id: t.id, title: t.title, description: cut(t.description, 600), due: when(t.dueAt), priority: t.priority,
      assignee: t.assignee ? name(t.assignee) : null, createdBy: t.createdBy, done: !!t.doneAt,
      about: t.user ? `user:${t.user.id} ${name(t.user)}` : t.lead ? `lead:${t.lead.id} ${name(t.lead)}` : null,
      comments: t.comments.reverse().map(c => ({ author: c.authorName, at: when(c.createdAt), text: cut(c.body, 300) })),
    };
  },
});

const listEvents = read({
  name: "list_events", sections: ["events", "broadcasts", "dashboard", "media"],
  about: "Мероприятия: ближайшие, прошедшие или все; с местами и числом записавшихся",
  args: `{ "when"?: "upcoming" | "past" | "all", "query"?: "завтрак", "limit"?: 10 }`,
  schema: z.object({ when: z.enum(["upcoming", "past", "all"]).default("upcoming"), query: z.string().max(100).optional(), limit: z.number().int().min(1).max(30).default(10) }),
  async run({ when: range, query, limit }) {
    const now = new Date();
    const events = await prisma.event.findMany({
      where: range === "upcoming" ? { date: { gte: new Date(now.getTime() - 3 * 3_600_000) }, isActive: true } : range === "past" ? { date: { lt: now } } : {},
      include: { category: { select: { name: true } }, registrations: { select: { status: true } }, guests: { select: { status: true } } },
      orderBy: { date: range === "past" ? "desc" : "asc" },
      take: query ? 300 : limit,
    });
    const hit = query ? matcher(query) : () => true;
    return events.filter(e => hit(e.title, e.category.name)).slice(0, limit).map(e => {
      const paid = e.registrations.filter(r => r.status === "paid").length + e.guests.filter(g => g.status === "paid").length;
      return {
        id: e.id, title: e.title, category: e.category.name, date: when(e.date), location: e.location,
        price: e.isFree ? "бесплатно" : e.price ? `${e.price} ₽` : "не указана",
        seats: e.maxParticipants ? `${paid} из ${e.maxParticipants}` : `${paid}, без лимита`,
        waitingPayment: e.registrations.filter(r => r.status === "pending").length || undefined,
        hiddenInBot: !e.showInBot || undefined, archived: !e.isActive || undefined,
      };
    });
  },
});

const getEvent = read({
  name: "get_event", sections: ["events", "broadcasts"],
  about: "Мероприятие целиком: описание, участники (статус оплаты, был ли), гости",
  args: `{ "id": "…" }`,
  schema: z.object({ id: z.string().min(1) }),
  async run({ id }) {
    const e = await prisma.event.findUnique({
      where: { id },
      include: { category: true, registrations: { include: { user: { select: { id: true, firstName: true, lastName: true } } } }, guests: true },
    });
    if (!e) return { error: "Мероприятие не найдено" };
    return {
      id: e.id, title: e.title, category: e.category.name, date: when(e.date), location: e.location, description: cut(e.description, 600),
      price: e.isFree ? "бесплатно" : e.price ? `${e.price} ₽` : "не указана", maxParticipants: e.maxParticipants || "без лимита",
      showInBot: e.showInBot, active: e.isActive, hasPaymentLink: !!e.paymentLink,
      participants: e.registrations.map(r => ({ userId: r.user.id, name: name(r.user), status: r.status === "paid" ? "оплачено" : "ждёт оплаты", attended: r.attended })),
      guests: e.guests.map(g => ({ id: g.id, name: name(g), status: g.status === "paid" ? "оплачено" : "ждёт оплаты", note: cut(g.note, 80) })),
    };
  },
});

const staff = read({
  name: "list_staff", sections: ["tasks", "pipeline"],
  about: "Сотрудники клуба — кому можно поручить задачу или передать заявку (id для assigneeId)",
  args: "{}",
  schema: z.object({}),
  async run() {
    return (await listStaff()).map(s => ({ id: s.id, name: s.name }));
  },
});

const OPTION_KINDS = ["event_categories", "knowledge_categories", "bots", "reasons", "club_groups", "pipeline_stages", "task_boards"] as const;

const options = read({
  name: "list_options", sections: "core",
  about: "Справочники с id: категории мероприятий, разделы базы знаний, боты, причины отказа и выхода, группы клуба, стадии воронки, доски задач",
  args: `{ "kind": ${OPTION_KINDS.map(k => `"${k}"`).join(" | ")} }`,
  schema: z.object({ kind: z.enum(OPTION_KINDS) }),
  async run({ kind }, who) {
    const sections: Record<string, import("@/lib/section-access").SectionKey> = { event_categories: "events", knowledge_categories: "knowledge", club_groups: "club_groups", pipeline_stages: "pipeline", task_boards: "tasks", reasons: "pipeline" };
    if (sections[kind] && !who.sections.includes(sections[kind])) return { error: "Доступ к справочнику закрыт" };
    if (kind === "bots" && !who.superAdmin) return { error: "Справочник ботов доступен супер-администратору" };
    switch (kind) {
      case "event_categories": return (await prisma.eventCategory.findMany({ orderBy: { name: "asc" } })).map(c => c.name);
      case "knowledge_categories": return (await prisma.knowledgeCategory.findMany({ orderBy: { order: "asc" }, include: { _count: { select: { articles: true } } } })).map(c => ({ id: c.id, name: c.name, parentId: c.parentId, articles: c._count.articles }));
      case "bots": return (await prisma.bot.findMany({ orderBy: { order: "asc" } })).map(b => ({ id: b.id, name: b.displayName || b.username, enabled: b.enabled, primary: b.isPrimary, modules: b.modules }));
      case "reasons": return (await prisma.reasonOption.findMany({ where: { isActive: true }, orderBy: [{ scope: "asc" }, { order: "asc" }] })).map(r => ({ scope: r.scope === "leave" ? "выход" : "отказ", label: r.label }));
      case "club_groups": return (await prisma.clubGroup.findMany({ where: { isActive: true }, orderBy: { name: "asc" } })).map(g => ({ id: g.id, name: g.name, kind: g.kind }));
      case "pipeline_stages": return COLUMNS.filter(c => c.dropTo).map(c => ({ to: c.dropTo, label: c.label, for: c.side === "lead" ? "заявка" : "резидент", hint: c.hint }));
      case "task_boards": return (await listBoards()).map(b => ({ id: b.id, name: b.name, columns: b.columns.map(c => ({ id: c.id, name: c.name, isDone: c.isDone })) }));
    }
  },
});

const pipeline = read({
  name: "pipeline_overview", sections: ["pipeline", "dashboard", "users", "analytics"],
  about: "Сколько людей в каждой колонке воронки и кто первые в ней",
  args: "{}",
  schema: z.object({}),
  async run() {
    const [leads, users] = await Promise.all([
      prisma.lead.findMany({ where: { userId: null }, select: { id: true, firstName: true, lastName: true, status: true }, orderBy: { updatedAt: "desc" } }),
      prisma.user.findMany({ where: { isDuplicate: false, isStaff: false }, select: { id: true, firstName: true, lastName: true, stage: true, paidUntil: true }, orderBy: { updatedAt: "desc" } }),
    ]);
    const cols = new Map<string, Array<{ ref: string; name: string }>>();
    for (const l of leads) { const k = leadColumn(l.status); cols.set(k, [...(cols.get(k) ?? []), { ref: `lead:${l.id}`, name: name(l) }]); }
    for (const u of users) { const k = userColumn(u); cols.set(k, [...(cols.get(k) ?? []), { ref: `user:${u.id}`, name: name(u) }]); }
    return COLUMNS.map(c => ({ column: c.label, key: c.key, count: cols.get(c.key)?.length ?? 0, first: c.terminal || c.key === "active" ? undefined : (cols.get(c.key) ?? []).slice(0, 5) }));
  },
});

const expiring = read({
  name: "expiring_memberships", sections: ["users", "pipeline", "dashboard", "finance"],
  about: "У кого членство истекает в ближайшие N дней или уже просрочено (за последние 60 дней)",
  args: `{ "days"?: 14 }`,
  schema: z.object({ days: z.number().int().min(1).max(120).default(14) }),
  async run({ days }) {
    const now = Date.now();
    const users = await prisma.user.findMany({
      where: { isDuplicate: false, isStaff: false, stage: { not: "left" }, paidUntil: { gte: new Date(now - 60 * 86_400_000), lte: new Date(now + days * 86_400_000) } },
      select: { id: true, firstName: true, lastName: true, paidUntil: true },
      orderBy: { paidUntil: "asc" },
    });
    return users.map(u => ({ ref: `user:${u.id}`, name: name(u), membership: membershipLabel(u.paidUntil) }));
  },
});

const dialogs = read({
  name: "recent_dialogs", sections: ["dialogs"],
  about: "Последние диалоги резидентов с ботом: кто писал, последнее сообщение, id диалога для ответа; можно по резиденту",
  args: `{ "personId"?: "id резидента" }`,
  schema: z.object({ personId: z.string().optional() }),
  async run({ personId }) {
    const rows = await prisma.dialog.findMany({
      where: personId ? { userId: personId } : {},
      include: { user: { select: { id: true, firstName: true, lastName: true } }, messages: { orderBy: { createdAt: "desc" }, take: 3 } },
      orderBy: { updatedAt: "desc" },
      take: personId ? 3 : 10,
    });
    return rows.map(d => ({
      dialogId: d.id, resident: `user:${d.user.id} ${name(d.user)}`, mode: d.status, updated: when(d.updatedAt),
      last: d.messages.reverse().map(m => ({ from: m.fromAdmin ? "менеджер" : m.fromBot ? "бот" : "резидент", text: cut(m.text, 160) })),
    }));
  },
});

const numbers = read({
  name: "club_numbers", sections: ["analytics", "dashboard"],
  about: "Ключевые цифры клуба за 30 дней: резиденты, внедрение, вышли, новые заявки, оплатившие, мероприятия и посещаемость",
  args: "{}",
  schema: z.object({}),
  deny: (who: Who) => (who.superAdmin || who.analytics ? null : "Цифры клуба видят супер-админ и те, кому он открыл «Аналитику»"),
  async run() {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const base = { isDuplicate: false, isStaff: false };
    const [inClub, onboarding, left, leads, paid, events, attended] = await Promise.all([
      prisma.user.count({ where: { ...base, stage: { in: ["active", "onboarding"] } } }),
      prisma.user.count({ where: { ...base, stage: "onboarding" } }),
      prisma.user.count({ where: { ...base, stage: "left", leftAt: { gte: since } } }),
      prisma.lead.count({ where: { createdAt: { gte: since } } }),
      prisma.lead.count({ where: { status: "paid", updatedAt: { gte: since } } }),
      prisma.event.count({ where: { date: { gte: since, lte: new Date() } } }),
      prisma.eventRegistration.count({ where: { attended: true, event: { date: { gte: since, lte: new Date() } } } }),
    ]);
    return { inClub, onboarding, leftLast30: left, newLeadsLast30: leads, paidLeadsLast30: paid, eventsLast30: events, attendedLast30: attended, more: pageByKey("analytics")?.href };
  },
});

const attendance = read({
  name: "attendance_report", sections: ["analytics", "events", "dashboard"],
  about: "Посещаемость мероприятий за любой период до года (месяц, квартал, весь 2026): посещения резидентов и гостей, без записи, охват клуба, неактивные, средние, конверсия, топ-5 резидентов, форматы, отмены и переносы, изменение к прошлому периоду",
  args: `{ "from": "2026-01-01", "to": "2026-11-30" }`,
  schema: z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
  deny: (who: Who) => (who.superAdmin || who.analytics ? null : "Аналитику видят супер-админ и те, кому он её открыл"),
  async run({ from, to }) {
    const period = parsePeriod(from, to);
    if ("error" in period) return { error: period.error };
    const r = await attendanceWithChange(period);
    // Таблицу по мероприятиям ужимаем: на год их сотни, а ассистенту нужны итоги
    return {
      period: `${r.from} — ${r.to}`,
      held: r.held, notMarked: r.held - r.marked, upcoming: r.upcoming,
      residentVisits: r.residentVisits, guestVisits: r.guestVisits, walkIns: r.walkIns, totalVisits: r.totalVisits,
      avgResidentsPerEvent: r.avgResidents, avgAllPerEvent: r.avgAll, conversionPct: r.conversion,
      uniqueResidents: r.uniqueResidents, residentsInClub: r.residentsTotal, coveragePct: r.coverage,
      inactiveResidents: r.inactive, inactiveSample: r.inactiveList.slice(0, 15).map(x => x.name),
      avgVisitsPerActiveResident: r.avgActivity,
      top5: r.topResidents.map(t => `${t.name} — ${t.visits}`),
      mostVisited: r.mostVisited ? `${r.mostVisited.title} (${r.mostVisited.date.slice(0, 10)}) — ${r.mostVisited.total}` : null,
      formats: r.formats.map(f => `${f.name}: ${f.visits} посещений, ${f.events} мер., ~${f.avg}`),
      cancelled: r.cancelled.map(c => `${c.title} ${c.date.slice(0, 10)}${c.note ? ` — ${c.note}` : ""}`),
      postponed: r.postponed.map(p => `${p.title}: ${p.from?.slice(0, 10) ?? "?"} → ${p.to.slice(0, 10)}`),
      previousPeriod: r.previous ? `${r.previous.from} — ${r.previous.to}` : null,
      visitsChangePct: r.visitsChange, coverageChangePp: r.coverageChange,
      byEvent: r.rows.slice(0, 40).map(x => `${x.date.slice(0, 10)} ${x.title}: резиденты ${x.residentsCame}/${x.residentsRegistered}, гости ${x.guestsCame}/${x.guestsRegistered}, без записи ${x.walkIns}${x.marked ? "" : " (не отмечено)"}`),
      more: `${pageByKey("analytics")?.href ?? "/analytics"}?tab=events`,
    };
  },
});

export const READ_TOOLS = [search, getPerson, today, listTasks, getTask, listEvents, getEvent, staff, options, pipeline, expiring, dialogs, numbers, attendance] as unknown as ReadTool[];
