/**
 * Инструменты изменений и переходов.
 *
 * Изменение ассистент только предлагает: карточкой с полями, которые сотрудник
 * может поправить, и кнопкой. Проверка — дважды: здесь (prepare), чтобы модель
 * сразу узнала об ошибке и исправилась, и в самом API раздела, через который
 * изменение выполняется. Своей записи в базу у ассистента нет: он вызывает те
 * же обработчики, что кнопки панели, — с теми же правами, проверками дублей,
 * уведомлениями и журналом. Удалять ассистент не умеет намеренно.
 */

import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { listStaff } from "@/lib/staff";
import { taskScope } from "@/lib/tasks";
import { visibleWhere, parseDue } from "@/lib/task-board";
import { COLUMNS, leadColumn, userColumn, loadColumns } from "@/lib/pipeline";
import { parseMskInput, formatMsk, toMskInputValue } from "@/lib/msk";
import { phoneDigits } from "@/lib/invite";
import { PAGES, pageByKey, canOpen, pageHref } from "./pages";
import { nav, write, type Field, type NavTool, type WriteTool, type ExecResult, type Who } from "./types";

import { POST as createTaskRoute } from "@/app/api/tasks/route";
import { PATCH as patchTaskRoute } from "@/app/api/tasks/[id]/route";
import { POST as commentTaskRoute } from "@/app/api/tasks/[id]/comments/route";
import { POST as createEventRoute } from "@/app/api/events/route";
import { PATCH as patchEventRoute } from "@/app/api/events/[id]/route";
import { POST as registerRoute } from "@/app/api/registrations/route";
import { POST as guestRoute } from "@/app/api/events/[id]/guests/route";
import { POST as createUserRoute } from "@/app/api/users/route";
import { PATCH as patchUserRoute } from "@/app/api/users/[id]/route";
import { POST as moveRoute } from "@/app/api/pipeline/move/route";
import { POST as assignRoute } from "@/app/api/pipeline/assign/route";
import { POST as knowledgeRoute } from "@/app/api/knowledge/route";
import { POST as broadcastRoute } from "@/app/api/broadcasts/route";
import { POST as replyRoute } from "@/app/api/dialogs/reply/route";
import { DELETE as deleteGuestRoute } from "@/app/api/events/[id]/guests/[guestId]/route";
import { DELETE as deleteCommentRoute } from "@/app/api/tasks/[id]/comments/[commentId]/route";
import { DELETE as deleteUserRoute } from "@/app/api/users/[id]/route";

// ── Вызов API раздела изнутри ────────────────────────────────────────────────

type Handler = (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

/**
 * Обработчик раздела, вызванный напрямую. Сессию он читает из cookies()
 * текущего запроса — того, с которым сотрудник нажал «Выполнить», так что и
 * права, и имя в журнале — его
 */
async function callRoute(handler: unknown, method: string, path: string, body?: unknown, params: Record<string, string> = {}, form?: FormData) {
  const init: ConstructorParameters<typeof NextRequest>[1] = { method };
  if (form) init.body = form;
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers = { "content-type": "application/json" }; }
  const res = await (handler as Handler)(new NextRequest(new URL(path, "http://panel.local"), init), { params: Promise.resolve(params) });
  const data = await res.json().catch(() => null) as Record<string, unknown> | null;
  return { ok: res.ok, status: res.status, data, error: data?.error ? String(data.error) : res.ok ? "" : `Раздел ответил ошибкой ${res.status}` };
}

const fail = (error: string): ExecResult => ({ ok: false, message: error });

/** Откатить можно только свежее: через полчаса сделанное уже могли подхватить люди */
const UNDO_WINDOW_MS = 30 * 60_000;
const fresh = (d: Date) => Date.now() - d.getTime() < UNDO_WINDOW_MS;

/** Вернуть прежние значения тех полей, что меняли */
const restoreOf = (v: Record<string, unknown>, body: Record<string, unknown>) => {
  const orig = (v._orig ?? {}) as Record<string, unknown>;
  return Object.fromEntries(Object.keys(body).map(k => [k, orig[k] ?? ""]));
};

// ── Общие проверки и подписи ─────────────────────────────────────────────────

const name = (u: { firstName: string; lastName?: string | null }) => `${u.firstName} ${u.lastName ?? ""}`.trim();
const when = (d: Date) => formatMsk(d, { weekday: "short" });
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const opt = z.string().trim().max(5000).optional();

const DATE_RE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2})?$/;

/** Дата от модели или из поля: «2026-10-30» или «2026-10-30T10:00» по МСК */
function parseWhen(v: unknown): Date | null | false {
  const s = str(v);
  if (!s) return null;
  if (!DATE_RE.test(s)) return false;
  const d = s.length === 10 ? parseDue(s) : parseMskInput(s);
  return d && !Number.isNaN(d.getTime()) ? d : false;
}

/** Значение для поля datetime-local карточки */
const toInput = (d: Date | null | undefined) => (d ? toMskInputValue(d) : "");

/**
 * Изменение существующего: в карточку кладём текущие значения с правками
 * поверх, а исходные — в _orig. При выполнении отправляем только то, что
 * действительно поменялось: иначе, например, «не выполнена» у открытой задачи
 * сбросила бы её колонку на доске
 */
function diff(values: Record<string, unknown>): Record<string, unknown> {
  const orig = (values._orig ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    if (k.startsWith("_")) continue;
    if (JSON.stringify(v ?? "") !== JSON.stringify(orig[k] ?? "")) out[k] = v;
  }
  return out;
}

const PRIORITY_OPTIONS = [
  { value: "urgent", label: "Срочно" },
  { value: "normal", label: "Обычно" },
  { value: "low", label: "Не срочно" },
];

async function staffOptions(): Promise<Field["options"]> {
  return [{ value: "", label: "Общая — без ответственного" }, ...(await listStaff()).map(s => ({ value: s.id, label: s.name }))];
}

async function personFact(userId?: string | null, leadId?: string | null): Promise<{ label: string; value: string } | string | null> {
  if (userId) {
    const u = await prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true } });
    return u ? { label: "Резидент", value: name(u) } : "Резидент не найден — сначала найдите его через search";
  }
  if (leadId) {
    const l = await prisma.lead.findUnique({ where: { id: leadId }, select: { firstName: true, lastName: true } });
    return l ? { label: "Заявка", value: name(l) } : "Заявка не найдена — сначала найдите её через search";
  }
  return null;
}

// ── Переходы ────────────────────────────────────────────────────────────────

const openPage = nav({
  name: "open_page", sections: "core",
  about: "Открыть раздел панели. Параметры — только те, что понимает раздел (указаны в справке разделов)",
  args: `{ "page": ${PAGES.map(p => `"${p.key}"`).join(" | ")}, "params"?: { "q": "…" } }`,
  schema: z.object({ page: z.string(), params: z.record(z.string(), z.union([z.string(), z.number()])).optional() }),
  async resolve({ page, params }, who) {
    const p = pageByKey(page);
    if (!p) throw new Error(`Нет раздела «${page}»`);
    if (!canOpen(p, who)) throw new Error(`Раздел «${p.label}» вам недоступен`);
    return { href: pageHref(p, params), label: p.label };
  },
});

const openCard = nav({
  name: "open_card", sections: "core",
  about: "Открыть карточку резидента (user) или заявки (lead) поверх текущей страницы",
  args: `{ "kind": "user" | "lead", "id": "…" }`,
  schema: z.object({ kind: z.enum(["user", "lead"]), id: z.string().min(1) }),
  async resolve({ kind, id }, who) {
    if (!who.sections.includes(kind === "user" ? "users" : "pipeline")) throw new Error("Доступ к карточке закрыт");
    const row = kind === "user"
      ? await prisma.user.findUnique({ where: { id }, select: { firstName: true, lastName: true } })
      : await prisma.lead.findUnique({ where: { id }, select: { firstName: true, lastName: true } });
    if (!row) throw new Error(kind === "user" ? "Резидент не найден" : "Заявка не найдена");
    return { card: { kind, id }, label: name(row) };
  },
});

const openTask = nav({
  name: "open_task", sections: ["tasks"],
  about: "Открыть задачу в разделе «Задачи»",
  args: `{ "id": "…" }`,
  schema: z.object({ id: z.string().min(1) }),
  async resolve({ id }, who) {
    const t = await prisma.task.findFirst({ where: { id, ...visibleWhere(await taskScope(who)) }, select: { title: true } });
    if (!t) throw new Error("Задача не найдена или недоступна");
    return { href: `/tasks?task=${encodeURIComponent(id)}`, label: t.title };
  },
});

// ── Задачи ──────────────────────────────────────────────────────────────────

const createTask = write({
  name: "create_task", sections: ["tasks", "dashboard", "pipeline", "users", "events", "dialogs"],
  about: "Поставить задачу сотруднику: что сделать, срок, срочность, ответственный, к какому резиденту или заявке",
  args: `{ "title": "Позвонить по продлению", "description"?: "…", "dueAt"?: "YYYY-MM-DD" | "YYYY-MM-DDTHH:mm", "priority"?: "urgent" | "normal" | "low", "assigneeId"?: "id сотрудника из list_staff", "userId"?: "id резидента", "leadId"?: "id заявки" }`,
  schema: z.object({
    title: z.string().trim().min(1, "Нужно название задачи").max(300),
    description: opt, dueAt: z.string().optional(), priority: z.enum(["urgent", "normal", "low"]).optional(),
    assigneeId: z.string().optional().nullable(), userId: z.string().optional().nullable(), leadId: z.string().optional().nullable(),
  }),
  async fields(who) {
    return [
      { key: "title", label: "Задача", type: "text", required: true },
      { key: "dueAt", label: "Срок", type: "datetime" },
      { key: "priority", label: "Срочность", type: "select", options: PRIORITY_OPTIONS },
      ...(who.superAdmin ? [{ key: "assigneeId", label: "Ответственный", type: "select" as const, options: await staffOptions() }] : []),
      { key: "description", label: "Описание", type: "textarea" },
    ];
  },
  async prepare(a, who) {
    const scope = await taskScope(who);
    if (!scope.all && !scope.staff) return "Ваш аккаунт не привязан к сотруднику — задачи ставить нельзя, попросите супер-админа привязать";
    const due = parseWhen(a.dueAt);
    if (due === false) return `Срок «${a.dueAt}» не понял — нужен формат YYYY-MM-DD или YYYY-MM-DDTHH:mm`;
    const facts: Array<{ label: string; value: string }> = [];
    const warnings: string[] = [];
    const person = await personFact(a.userId, a.leadId);
    if (typeof person === "string") return person;
    if (person) facts.push(person);
    let assigneeId = a.assigneeId || "";
    if (!scope.all) {
      assigneeId = scope.staff!.id;
      facts.push({ label: "Ответственный", value: `${scope.staff!.name} — ассистент ставит задачи себе` });
    } else if (assigneeId && !(await prisma.user.findFirst({ where: { id: assigneeId, isStaff: true } }))) {
      return "Ответственный не найден среди сотрудников — возьмите id из list_staff";
    }
    if (due && due.getTime() < Date.now()) warnings.push("Срок уже прошёл — задача сразу станет просроченной");
    return {
      title: "Новая задача", facts, warnings, confirmLabel: "Создать задачу",
      values: { title: a.title, description: a.description ?? "", dueAt: toInput(due), priority: a.priority ?? "normal", assigneeId, userId: a.userId ?? "", leadId: a.leadId ?? "" },
    };
  },
  async exec(v) {
    const r = await callRoute(createTaskRoute, "POST", "/api/tasks", {
      title: v.title, description: v.description, dueAt: v.dueAt || null, priority: v.priority,
      assigneeId: v.assigneeId || null, userId: v.userId || null, leadId: v.leadId || null,
    });
    if (!r.ok) return fail(r.error);
    const id = String(r.data?.id);
    return { ok: true, message: `Задача «${v.title}» создана`, open: { href: `/tasks?task=${id}`, label: "Открыть задачу" }, memo: `создана task:${id} «${v.title}»`, undo: { id } };
  },
  // Свою свежую задачу убираем целиком, пока её никто не обсуждал. API удаления
  // задач открыт только супер-админу, а отменить своё должен уметь каждый
  async undo({ id }, who) {
    const t = await prisma.task.findUnique({ where: { id: String(id) }, include: { _count: { select: { comments: true, files: true } } } });
    if (!t) return fail("Задачи уже нет");
    if (t.createdById !== who.id || !fresh(t.createdAt)) return fail("Отменить можно только свою задачу в первые полчаса — дальше удаляется в «Задачах»");
    if (t._count.comments || t._count.files) return fail("В задаче уже есть комментарии или файлы — удалите её в «Задачах», если она не нужна");
    await prisma.task.delete({ where: { id: t.id } });
    return { ok: true, message: `Задача «${t.title}» отменена`, memo: `отменена task:${t.id}` };
  },
});

const updateTask = write({
  name: "update_task", sections: ["tasks", "dashboard"],
  about: "Изменить задачу: перенести срок, сменить срочность или ответственного, отметить выполненной или вернуть в работу, поправить текст",
  args: `{ "id": "…", "title"?: "…", "dueAt"?: "YYYY-MM-DDTHH:mm" | "" (снять срок), "priority"?: "urgent" | "normal" | "low", "done"?: true | false, "assigneeId"?: "id сотрудника" | "", "description"?: "…" }`,
  schema: z.object({
    id: z.string().min(1), title: z.string().trim().min(1).max(300).optional(), dueAt: z.string().optional(),
    priority: z.enum(["urgent", "normal", "low"]).optional(), done: z.boolean().optional(),
    assigneeId: z.string().optional().nullable(), description: opt,
  }),
  async fields(who) {
    return [
      { key: "title", label: "Задача", type: "text", required: true },
      { key: "dueAt", label: "Срок", type: "datetime" },
      { key: "priority", label: "Срочность", type: "select", options: PRIORITY_OPTIONS },
      { key: "done", label: "Выполнена", type: "checkbox" },
      ...(who.superAdmin ? [{ key: "assigneeId", label: "Ответственный", type: "select" as const, options: await staffOptions() }] : []),
      { key: "description", label: "Описание", type: "textarea" },
    ];
  },
  async prepare(a, who) {
    const t = await prisma.task.findFirst({ where: { id: a.id, ...visibleWhere(await taskScope(who)) } });
    if (!t) return "Задача не найдена или это не ваша задача";
    const due = a.dueAt === undefined ? t.dueAt : parseWhen(a.dueAt);
    if (due === false) return `Срок «${a.dueAt}» не понял — нужен формат YYYY-MM-DD или YYYY-MM-DDTHH:mm`;
    if (a.assigneeId !== undefined && (a.assigneeId ?? "") !== (t.assigneeId ?? "") && !who.superAdmin) return "Передавать задачи другим может только супер-админ";
    const orig = { title: t.title, dueAt: toInput(t.dueAt), priority: t.priority, done: !!t.doneAt, assigneeId: t.assigneeId ?? "", description: t.description };
    const values = {
      title: a.title ?? t.title, dueAt: toInput(due), priority: a.priority ?? t.priority, done: a.done ?? !!t.doneAt,
      assigneeId: a.assigneeId === undefined ? t.assigneeId ?? "" : a.assigneeId ?? "", description: a.description ?? t.description,
    };
    const changes = Object.keys(diff({ ...values, _orig: orig }));
    if (!changes.length) return "Ничего не меняется — значения уже такие";
    const labels: Record<string, string> = { title: "название", dueAt: "срок", priority: "срочность", done: "выполнение", assigneeId: "ответственный", description: "описание" };
    const warnings = due && values.dueAt !== orig.dueAt && due.getTime() < Date.now() ? ["Новый срок уже прошёл"] : [];
    return {
      title: "Изменить задачу", facts: [{ label: "Задача", value: t.title }, { label: "Меняем", value: changes.map(k => labels[k]).join(", ") }],
      warnings, confirmLabel: "Сохранить", values: { ...values, id: t.id, _orig: orig },
    };
  },
  async exec(v) {
    const body = diff(v);
    if ("dueAt" in body) body.dueAt = body.dueAt || null;
    if ("assigneeId" in body) body.assigneeId = body.assigneeId || null;
    if (!Object.keys(body).length) return fail("Ничего не изменилось");
    const id = String(v.id);
    const r = await callRoute(patchTaskRoute, "PATCH", `/api/tasks/${id}`, body, { id });
    if (!r.ok) return fail(r.error);
    return { ok: true, message: body.done === true ? `Задача «${v.title}» выполнена` : `Задача «${v.title}» обновлена`, open: { href: `/tasks?task=${id}`, label: "Открыть задачу" }, memo: `изменена task:${id}`, undo: { id, restore: restoreOf(v, body) } };
  },
  async undo({ id, restore }) {
    const body = { ...(restore as Record<string, unknown>) };
    if ("dueAt" in body) body.dueAt = body.dueAt || null;
    if ("assigneeId" in body) body.assigneeId = body.assigneeId || null;
    const r = await callRoute(patchTaskRoute, "PATCH", `/api/tasks/${id}`, body, { id: String(id) });
    return r.ok ? { ok: true, message: "Задача возвращена как была", memo: `откат task:${id}` } : fail(r.error);
  },
});

const commentTask = write({
  name: "comment_task", sections: ["tasks"],
  about: "Написать комментарий к задаче (можно с отсылкой @[Имя](/users/id))",
  args: `{ "id": "id задачи", "text": "…" }`,
  schema: z.object({ id: z.string().min(1), text: z.string().trim().min(1, "Пустой комментарий").max(20000) }),
  fields: () => [{ key: "text", label: "Комментарий", type: "textarea", required: true }],
  async prepare(a, who) {
    const t = await prisma.task.findFirst({ where: { id: a.id, ...visibleWhere(await taskScope(who)) }, select: { id: true, title: true } });
    if (!t) return "Задача не найдена или недоступна";
    return { title: "Комментарий к задаче", facts: [{ label: "Задача", value: t.title }], warnings: [], confirmLabel: "Отправить комментарий", values: { id: t.id, text: a.text } };
  },
  async exec(v) {
    const id = String(v.id);
    const form = new FormData();
    form.set("body", String(v.text ?? ""));
    const r = await callRoute(commentTaskRoute, "POST", `/api/tasks/${id}/comments`, undefined, { id }, form);
    if (!r.ok) return fail(r.error);
    return { ok: true, message: "Комментарий добавлен", open: { href: `/tasks?task=${id}`, label: "Открыть задачу" }, undo: { id, commentId: String(r.data?.id ?? "") } };
  },
  async undo({ id, commentId }) {
    if (!commentId) return fail("Не знаю, какой комментарий убрать");
    const r = await callRoute(deleteCommentRoute, "DELETE", `/api/tasks/${id}/comments/${commentId}`, undefined, { id: String(id), commentId: String(commentId) });
    return r.ok ? { ok: true, message: "Комментарий убран" } : fail(r.error);
  },
});

// ── Мероприятия ─────────────────────────────────────────────────────────────

const EVENT_FIELDS: Field[] = [
  { key: "title", label: "Название", type: "text", required: true },
  { key: "category", label: "Категория", type: "text", required: true, hint: "Новая категория появится сама" },
  { key: "date", label: "Дата и время (МСК)", type: "datetime", required: true },
  { key: "location", label: "Адрес", type: "text" },
  { key: "price", label: "Стоимость, ₽", type: "number", hint: "0 — не указана" },
  { key: "isFree", label: "Бесплатно", type: "checkbox" },
  { key: "maxParticipants", label: "Мест", type: "number", hint: "0 — без ограничения" },
  { key: "showInBot", label: "Показывать в боте", type: "checkbox" },
  { key: "description", label: "Описание", type: "textarea" },
];

function checkEventNumbers(price: unknown, seats: unknown): string | null {
  if (price !== undefined && (!Number.isInteger(Number(price)) || Number(price) < 0)) return "Стоимость — целое число рублей, не меньше нуля";
  if (seats !== undefined && (!Number.isInteger(Number(seats)) || Number(seats) < 0)) return "Мест — целое число, 0 — без ограничения";
  return null;
}

const createEvent = write({
  name: "create_event", sections: ["events"],
  about: "Создать мероприятие: название, категория, дата и время, адрес, стоимость, места, описание",
  args: `{ "title": "…", "category": "точное имя из list_options event_categories или новое", "date": "YYYY-MM-DDTHH:mm", "location"?: "…", "price"?: 0, "isFree"?: false, "maxParticipants"?: 0, "showInBot"?: true, "description"?: "…" }`,
  schema: z.object({
    title: z.string().trim().min(1, "Нужно название").max(200), category: z.string().trim().min(1, "Нужна категория").max(80),
    date: z.string().min(1, "Нужны дата и время"), location: opt, price: z.number().optional(), isFree: z.boolean().optional(),
    maxParticipants: z.number().optional(), showInBot: z.boolean().optional(), description: opt,
  }),
  fields: () => EVENT_FIELDS,
  async prepare(a) {
    const date = parseWhen(a.date);
    if (!date) return `Дату «${a.date}» не понял — нужен формат YYYY-MM-DDTHH:mm`;
    const bad = checkEventNumbers(a.price, a.maxParticipants);
    if (bad) return bad;
    const warnings: string[] = [];
    if (date.getTime() < Date.now()) warnings.push("Дата уже прошла");
    if (a.date.length === 10) warnings.push("Время не указано — поставил 00:00, поправьте");
    const known = await prisma.eventCategory.findUnique({ where: { name: a.category } });
    if (!known) warnings.push(`Категории «${a.category}» ещё нет — она будет создана`);
    const showInBot = a.showInBot ?? true;
    return {
      title: "Новое мероприятие", facts: [], warnings, confirmLabel: "Создать мероприятие",
      outward: showInBot ? "Мероприятие сразу появится у резидентов в боте" : undefined,
      values: { title: a.title, category: a.category, date: toInput(date), location: a.location ?? "", price: a.isFree ? 0 : a.price ?? 0, isFree: a.isFree ?? false, maxParticipants: a.maxParticipants ?? 0, showInBot, description: a.description ?? "" },
    };
  },
  async exec(v) {
    const r = await callRoute(createEventRoute, "POST", "/api/events", { ...v, description: String(v.description ?? ""), location: str(v.location) || null });
    if (!r.ok) return fail(r.error);
    return { ok: true, message: `Мероприятие «${v.title}» создано`, open: { href: "/events", label: "Открыть мероприятия" }, memo: `создано event:${r.data?.id} «${v.title}»`, undo: { id: String(r.data?.id) } };
  },
  // Пока на мероприятие никто не записан, его можно убрать бесследно
  async undo({ id }) {
    const e = await prisma.event.findUnique({ where: { id: String(id) }, include: { _count: { select: { registrations: true, guests: true, photos: true, notes: true } } } });
    if (!e) return fail("Мероприятия уже нет");
    const c = e._count;
    if (c.registrations || c.guests || c.photos || c.notes || !fresh(e.createdAt)) return fail("На мероприятие уже записывались или прошло больше получаса — уберите его в архив в «Мероприятиях»");
    await prisma.event.delete({ where: { id: e.id } });
    return { ok: true, message: `Мероприятие «${e.title}» отменено`, memo: `отменено event:${e.id}` };
  },
});

const updateEvent = write({
  name: "update_event", sections: ["events"],
  about: "Изменить мероприятие: перенести дату, сменить адрес, цену, места, описание, скрыть из бота или убрать в архив",
  args: `{ "id": "…", "title"?, "category"?, "date"?: "YYYY-MM-DDTHH:mm", "location"?, "price"?, "isFree"?, "maxParticipants"?, "showInBot"?, "isActive"?: false (в архив), "description"? }`,
  schema: z.object({
    id: z.string().min(1), title: z.string().trim().min(1).max(200).optional(), category: z.string().trim().min(1).max(80).optional(),
    date: z.string().optional(), location: opt, price: z.number().optional(), isFree: z.boolean().optional(),
    maxParticipants: z.number().optional(), showInBot: z.boolean().optional(), isActive: z.boolean().optional(), description: opt,
  }),
  fields: () => [...EVENT_FIELDS, { key: "isActive", label: "Активно (не в архиве)", type: "checkbox" }],
  async prepare(a) {
    const e = await prisma.event.findUnique({ where: { id: a.id }, include: { category: true } });
    if (!e) return "Мероприятие не найдено";
    const date = a.date === undefined ? e.date : parseWhen(a.date);
    if (!date) return `Дату «${a.date}» не понял — нужен формат YYYY-MM-DDTHH:mm`;
    const bad = checkEventNumbers(a.price, a.maxParticipants);
    if (bad) return bad;
    const orig = { title: e.title, category: e.category.name, date: toInput(e.date), location: e.location ?? "", price: e.price, isFree: e.isFree, maxParticipants: e.maxParticipants, showInBot: e.showInBot, isActive: e.isActive, description: e.description };
    const values = {
      title: a.title ?? orig.title, category: a.category ?? orig.category, date: toInput(date), location: a.location ?? orig.location,
      price: a.price ?? orig.price, isFree: a.isFree ?? orig.isFree, maxParticipants: a.maxParticipants ?? orig.maxParticipants,
      showInBot: a.showInBot ?? orig.showInBot, isActive: a.isActive ?? orig.isActive, description: a.description ?? orig.description,
    };
    const changes = Object.keys(diff({ ...values, _orig: orig }));
    if (!changes.length) return "Ничего не меняется — значения уже такие";
    const warnings: string[] = [];
    const confirm: string[] = [];
    const regs = await prisma.eventRegistration.count({ where: { eventId: e.id } });
    if (changes.includes("date") && regs) confirm.push(`Записано ${regs} — о переносе бот сам не сообщит, предупредите рассылкой`);
    if (values.isFree && !orig.isFree) confirm.push("Ссылка и реквизиты оплаты будут убраны");
    if (changes.includes("isActive") && !values.isActive) confirm.push("Мероприятие уйдёт в архив и пропадёт из бота");
    const outward = changes.includes("showInBot") && values.showInBot ? "Мероприятие появится у резидентов в боте" : undefined;
    return { title: "Изменить мероприятие", facts: [{ label: "Мероприятие", value: `${e.title}, ${when(e.date)}` }], warnings, confirm, outward, confirmLabel: "Сохранить", values: { ...values, id: e.id, _orig: orig } };
  },
  async exec(v) {
    const body = diff(v);
    if (!Object.keys(body).length) return fail("Ничего не изменилось");
    const id = String(v.id);
    const r = await callRoute(patchEventRoute, "PATCH", `/api/events/${id}`, body, { id });
    if (!r.ok) return fail(r.error);
    return { ok: true, message: `Мероприятие «${v.title}» обновлено`, open: { href: "/events", label: "Открыть мероприятия" }, memo: `изменено event:${id}`, undo: { id, restore: restoreOf(v, body) } };
  },
  async undo({ id, restore }) {
    const r = await callRoute(patchEventRoute, "PATCH", `/api/events/${id}`, restore, { id: String(id) });
    return r.ok ? { ok: true, message: "Мероприятие возвращено как было", memo: `откат event:${id}` } : fail(r.error);
  },
});

const registerResidents = write({
  name: "register_to_event", sections: ["events", "users"],
  about: "Записать одного или нескольких резидентов на мероприятие",
  args: `{ "eventId": "…", "userIds": ["id резидента", …], "status"?: "paid" (оплачено / бесплатно) | "pending" (ждём оплату), "notify"?: true (бот напишет им о записи) }`,
  schema: z.object({ eventId: z.string().min(1), userIds: z.array(z.string()).min(1, "Кого записать?").max(50), status: z.enum(["paid", "pending"]).optional(), notify: z.boolean().optional() }),
  fields: () => [
    { key: "status", label: "Оплата", type: "select", options: [{ value: "paid", label: "Оплачено / бесплатно" }, { value: "pending", label: "Ждём оплату" }] },
    { key: "notify", label: "Бот напишет о записи", type: "checkbox" },
  ],
  async prepare(a) {
    const e = await prisma.event.findUnique({ where: { id: a.eventId }, include: { registrations: { select: { userId: true, status: true } }, guests: { where: { status: "paid" }, select: { id: true } } } });
    if (!e) return "Мероприятие не найдено";
    const users = await prisma.user.findMany({ where: { id: { in: a.userIds } }, select: { id: true, firstName: true, lastName: true, status: true, telegramId: true } });
    if (users.length !== new Set(a.userIds).size) return "Кого-то из резидентов не нашёл — проверьте id через search";
    const warnings: string[] = [];
    const already = users.filter(u => e.registrations.some(r => r.userId === u.id));
    if (already.length) warnings.push(`Уже записаны: ${already.map(name).join(", ")} — статус оплаты обновится`);
    const blocked = users.filter(u => u.status === "blocked");
    if (blocked.length) warnings.push(`Заблокированы, их пропустим: ${blocked.map(name).join(", ")}`);
    const status = a.status ?? (e.isFree ? "paid" : "pending");
    const taken = e.registrations.filter(r => r.status === "paid").length + e.guests.length;
    if (e.maxParticipants && status === "paid" && taken + users.length - already.length > e.maxParticipants) warnings.push(`Мест ${e.maxParticipants}, занято ${taken} — может не хватить`);
    if (e.date.getTime() < Date.now()) warnings.push("Мероприятие уже прошло");
    const notify = a.notify ?? true;
    const confirm = users.length > 5 ? [`Сразу ${users.length} человек — проверьте список`] : [];
    const noTg = users.filter(u => !u.telegramId);
    if (notify && noTg.length) warnings.push(`Без Telegram, сообщение не получат: ${noTg.map(name).join(", ")}`);
    return {
      title: "Запись на мероприятие",
      facts: [{ label: "Мероприятие", value: `${e.title}, ${when(e.date)}` }, { label: users.length > 1 ? `Резиденты (${users.length})` : "Резидент", value: users.map(name).join(", ") }],
      warnings, confirm, confirmLabel: users.length > 1 ? `Записать ${users.length}` : "Записать",
      outward: notify ? "Бот напишет резидентам, что они записаны" : undefined,
      values: { eventId: e.id, userIds: users.map(u => u.id), status, notify },
    };
  },
  async exec(v) {
    const r = await callRoute(registerRoute, "POST", "/api/registrations", { eventId: v.eventId, userIds: v.userIds, status: v.status, notify: v.notify === true });
    if (!r.ok) return fail(r.error);
    const skipped = Array.isArray(r.data?.skipped) ? (r.data!.skipped as Array<{ name: string; reason: string }>) : [];
    return { ok: true, message: `Записал${skipped.length ? `, кроме: ${skipped.map(s => `${s.name} (${s.reason})`).join(", ")}` : ""}`, open: { href: "/events", label: "Открыть мероприятия" }, memo: `записаны на event:${v.eventId}` };
  },
});

const addGuest = write({
  name: "add_event_guest", sections: ["events"],
  about: "Записать гостя на мероприятие — человека не из клуба: друга резидента, партнёра, спикера",
  args: `{ "eventId": "…", "firstName": "…", "lastName"?: "…", "phone"?: "…", "note"?: "кто пригласил", "status"?: "paid" | "pending" }`,
  schema: z.object({ eventId: z.string().min(1), firstName: z.string().trim().min(1, "Нужно имя гостя").max(100), lastName: opt, phone: opt, note: opt, status: z.enum(["paid", "pending"]).optional() }),
  fields: () => [
    { key: "firstName", label: "Имя", type: "text", required: true },
    { key: "lastName", label: "Фамилия", type: "text" },
    { key: "phone", label: "Телефон", type: "text" },
    { key: "status", label: "Оплата", type: "select", options: [{ value: "paid", label: "Оплачено / бесплатно" }, { value: "pending", label: "Ждём оплату" }] },
    { key: "note", label: "Заметка", type: "text", hint: "Кто пригласил, что важно" },
  ],
  async prepare(a) {
    const e = await prisma.event.findUnique({ where: { id: a.eventId }, select: { id: true, title: true, date: true } });
    if (!e) return "Мероприятие не найдено";
    const warnings: string[] = [];
    const digits = phoneDigits(a.phone ?? null);
    if (digits) {
      const resident = await prisma.user.findFirst({ where: { phoneDigits: digits }, select: { id: true, firstName: true, lastName: true } });
      if (resident) warnings.push(`Это телефон резидента ${name(resident)} (user:${resident.id}) — его лучше записать как резидента`);
    }
    return {
      title: "Гость на мероприятие", facts: [{ label: "Мероприятие", value: `${e.title}, ${when(e.date)}` }], warnings, confirmLabel: "Записать гостя",
      values: { eventId: e.id, firstName: a.firstName, lastName: a.lastName ?? "", phone: a.phone ?? "", note: a.note ?? "", status: a.status ?? "paid" },
    };
  },
  async exec(v) {
    const id = String(v.eventId);
    const r = await callRoute(guestRoute, "POST", `/api/events/${id}/guests`, v, { id });
    if (!r.ok) return fail(r.error);
    return { ok: true, message: `Гость ${name({ firstName: String(v.firstName), lastName: str(v.lastName) })} записан`, open: { href: "/events", label: "Открыть мероприятия" }, undo: { eventId: id, guestId: String(r.data?.id ?? "") } };
  },
  async undo({ eventId, guestId }) {
    const r = await callRoute(deleteGuestRoute, "DELETE", `/api/events/${eventId}/guests/${guestId}`, undefined, { id: String(eventId), guestId: String(guestId) });
    return r.ok ? { ok: true, message: "Гость снят с мероприятия" } : fail(r.error);
  },
});

// ── Резиденты ───────────────────────────────────────────────────────────────

const PROFILE_FIELDS: Field[] = [
  { key: "firstName", label: "Имя", type: "text", required: true },
  { key: "lastName", label: "Фамилия", type: "text" },
  { key: "phone", label: "Телефон", type: "text" },
  { key: "username", label: "Ник в Telegram", type: "text", hint: "Без @" },
  { key: "bizField", label: "Сфера бизнеса", type: "text" },
  { key: "about", label: "О себе", type: "textarea" },
  { key: "notes", label: "Заметки", type: "textarea" },
];

async function duplicateOf(phone: string | undefined, username: string | undefined, exceptId?: string): Promise<string | null> {
  const digits = phoneDigits(phone ?? null);
  const nick = (username ?? "").replace(/^@/, "").trim();
  const other = digits
    ? await prisma.user.findFirst({ where: { phoneDigits: digits, ...(exceptId ? { id: { not: exceptId } } : {}) } })
    : nick ? await prisma.user.findFirst({ where: { username: nick, ...(exceptId ? { id: { not: exceptId } } : {}) } }) : null;
  return other ? `Такой уже есть: ${name(other)} (user:${other.id}) — откройте его карточку, а не заводите второго` : null;
}

const createResident = write({
  name: "create_resident", sections: ["users", "pipeline"],
  about: "Завести карточку резидента или сотрудника. Telegram ID не нужен — бот подставит его сам по ссылке-приглашению",
  args: `{ "firstName": "…", "lastName"?, "phone"?, "username"?, "bizField"?, "about"?, "notes"?, "newcomer"?: true (новичок — сразу во внедрение), "isStaff"?: false }`,
  schema: z.object({
    firstName: z.string().trim().min(1, "Нужно имя").max(100), lastName: opt, phone: opt, username: opt, bizField: opt, about: opt, notes: opt,
    newcomer: z.boolean().optional(), isStaff: z.boolean().optional(),
  }),
  fields: () => [...PROFILE_FIELDS, { key: "newcomer", label: "Новичок — во внедрение", type: "checkbox" }, { key: "isStaff", label: "Сотрудник клуба", type: "checkbox" }],
  async prepare(a) {
    const dup = await duplicateOf(a.phone, a.username);
    if (dup) return dup;
    const warnings: string[] = [];
    const confirm: string[] = [];
    const namesake = await prisma.user.findFirst({ where: { firstName: a.firstName, lastName: a.lastName || null, isDuplicate: false } });
    if (namesake) confirm.push(`Уже есть ${name(namesake)} (user:${namesake.id}) — проверьте, не тот же ли человек`);
    if (!a.phone && !a.username) warnings.push("Без телефона и ника карточку будет трудно найти — после создания отправьте человеку ссылку-приглашение");
    return {
      title: a.isStaff ? "Новый сотрудник" : "Новый резидент", facts: [], warnings, confirm, confirmLabel: "Создать карточку",
      values: { firstName: a.firstName, lastName: a.lastName ?? "", phone: a.phone ?? "", username: a.username ?? "", bizField: a.bizField ?? "", about: a.about ?? "", notes: a.notes ?? "", newcomer: a.newcomer ?? false, isStaff: a.isStaff ?? false },
    };
  },
  async exec(v) {
    const r = await callRoute(createUserRoute, "POST", "/api/users", v);
    if (!r.ok) return fail(r.error);
    const id = String(r.data?.id);
    const who = name({ firstName: String(v.firstName), lastName: str(v.lastName) });
    return { ok: true, message: `Карточка «${who}» создана${r.data?.warning ? ` (${r.data.warning})` : ""}`, open: { card: { kind: "user", id }, label: "Открыть карточку" }, memo: `создан user:${id} ${who}`, undo: { id } };
  },
  // Удаление резидента — право супер-админа, и API само откажет, если у
  // карточки уже есть история: записи, платежи, диалоги
  async undo({ id }, who) {
    if (!who.superAdmin) return fail("Убрать карточку может только супер-админ — заблокируйте её, если она лишняя");
    const u = await prisma.user.findUnique({ where: { id: String(id) }, select: { createdAt: true } });
    if (!u) return fail("Карточки уже нет");
    if (!fresh(u.createdAt)) return fail("Прошло больше получаса — удаляется в карточке резидента");
    const r = await callRoute(deleteUserRoute, "DELETE", `/api/users/${id}`, undefined, { id: String(id) });
    return r.ok ? { ok: true, message: "Карточка убрана", memo: `отменён user:${id}` } : fail(r.error);
  },
});

const updateResident = write({
  name: "update_resident", sections: ["users", "pipeline", "coffee"],
  about: "Поправить карточку резидента: имя, телефон, ник, анкету (сфера, описание бизнеса, о себе), заметки, внутреннюю пометку",
  args: `{ "id": "…", "firstName"?, "lastName"?, "phone"?, "username"?, "bizField"?, "bizDescription"?, "about"?, "notes"?, "internalNote"? }`,
  schema: z.object({ id: z.string().min(1), firstName: z.string().trim().min(1).max(100).optional(), lastName: opt, phone: opt, username: opt, bizField: opt, bizDescription: opt, about: opt, notes: opt, internalNote: opt }),
  fields: () => [...PROFILE_FIELDS, { key: "bizDescription", label: "Описание бизнеса", type: "textarea" }, { key: "internalNote", label: "Внутренняя пометка", type: "textarea", hint: "Видит только менеджер" }],
  async prepare(a) {
    const u = await prisma.user.findUnique({ where: { id: a.id } });
    if (!u) return "Резидент не найден";
    const dup = await duplicateOf(a.phone, a.username, u.id);
    if (dup) return dup;
    const keys = ["firstName", "lastName", "phone", "username", "bizField", "bizDescription", "about", "notes", "internalNote"] as const;
    const orig = Object.fromEntries(keys.map(k => [k, (u[k] as string | null) ?? ""]));
    const values = Object.fromEntries(keys.map(k => [k, a[k] ?? orig[k]]));
    const changes = Object.keys(diff({ ...values, _orig: orig }));
    if (!changes.length) return "Ничего не меняется — значения уже такие";
    const labels = Object.fromEntries([...PROFILE_FIELDS, { key: "bizDescription", label: "Описание бизнеса" }, { key: "internalNote", label: "Внутренняя пометка" }].map(f => [f.key, f.label.toLowerCase()]));
    return { title: "Изменить карточку", facts: [{ label: "Резидент", value: name(u) }, { label: "Меняем", value: changes.map(k => labels[k]).join(", ") }], warnings: [], confirmLabel: "Сохранить", values: { ...values, id: u.id, _orig: orig } };
  },
  async exec(v) {
    const body = diff(v);
    if (!Object.keys(body).length) return fail("Ничего не изменилось");
    const id = String(v.id);
    const r = await callRoute(patchUserRoute, "PATCH", `/api/users/${id}`, body, { id });
    if (!r.ok) return fail(r.error);
    return { ok: true, message: "Карточка обновлена", open: { card: { kind: "user", id }, label: "Открыть карточку" }, memo: `изменён user:${id}`, undo: { id, restore: restoreOf(v, body) } };
  },
  async undo({ id, restore }) {
    const r = await callRoute(patchUserRoute, "PATCH", `/api/users/${id}`, restore, { id: String(id) });
    return r.ok ? { ok: true, message: "Карточка возвращена как была", memo: `откат user:${id}` } : fail(r.error);
  },
});

// ── Воронка ─────────────────────────────────────────────────────────────────

const STAGE_OPTIONS = COLUMNS.filter(c => c.dropTo).map(c => ({ value: c.dropTo!, label: `${c.label} · ${c.side === "lead" ? "заявка" : "резидент"}` }));

const moveStage = write({
  name: "move_stage", sections: ["pipeline", "users"],
  about: "Перевести заявку или резидента на другую стадию воронки. Для «Отказ» и «Вышли» нужна причина из list_options reasons, для «Встреча» — дата встречи",
  args: `{ "kind": "lead" | "user", "id": "…", "to": ${COLUMNS.filter(c => c.dropTo).map(c => `"${c.dropTo}"`).join(" | ")}, "reason"?: "текст причины", "note"?: "…", "meetingAt"?: "YYYY-MM-DDTHH:mm", "leftAt"?: "YYYY-MM-DD" }`,
  schema: z.object({ kind: z.enum(["lead", "user"]), id: z.string().min(1), to: z.string().min(1), reason: opt, note: opt, meetingAt: z.string().optional(), leftAt: z.string().optional() }),
  async fields() {
    const reasons = await prisma.reasonOption.findMany({ where: { isActive: true }, orderBy: [{ scope: "asc" }, { order: "asc" }] });
    return [
      { key: "to", label: "Стадия", type: "select", options: STAGE_OPTIONS, required: true },
      { key: "reason", label: "Причина", type: "select", options: [{ value: "", label: "—" }, ...reasons.map(r => ({ value: r.label, label: `${r.label} · ${r.scope === "leave" ? "выход" : "отказ"}` }))] },
      { key: "meetingAt", label: "Встреча с основателями", type: "datetime" },
      { key: "leftAt", label: "Дата выхода", type: "date", hint: "Пусто — сегодня" },
      { key: "note", label: "Комментарий", type: "text" },
    ];
  },
  async prepare(a) {
    const col = COLUMNS.find(c => c.dropTo === a.to);
    if (!col) return `Нет стадии «${a.to}» — возьмите из list_options pipeline_stages`;
    if ((col.side === "lead") !== (a.kind === "lead") && !(a.kind === "lead" && a.to === "onboarding")) {
      return a.kind === "lead" ? `«${col.label}» — стадия резидента, заявку туда не перевести` : `«${col.label}» — стадия заявки, резидента туда не перевести`;
    }
    const row = a.kind === "user"
      ? await prisma.user.findUnique({ where: { id: a.id }, select: { firstName: true, lastName: true, stage: true, paidUntil: true } })
      : await prisma.lead.findUnique({ where: { id: a.id }, select: { firstName: true, lastName: true, status: true } });
    if (!row) return a.kind === "user" ? "Резидент не найден" : "Заявка не найдена";
    const from = "stage" in row ? userColumn(row) : leadColumn(row.status);
    if (from === col.key) return `Уже в «${col.label}»`;
    if ((a.to === "rejected" || a.to === "left") && !a.reason) return `Для «${col.label}» нужна причина — спросите сотрудника или предложите из list_options reasons`;
    const meeting = a.meetingAt ? parseWhen(a.meetingAt) : null;
    if (meeting === false) return `Дату встречи «${a.meetingAt}» не понял — нужен формат YYYY-MM-DDTHH:mm`;
    const cols = await loadColumns();
    const live = cols.find(c => c.key === col.key);
    const warnings: string[] = [];
    const confirm: string[] = [];
    if (a.kind === "lead" && a.to === "onboarding") confirm.push("Это подтверждение оплаты: заявка станет резидентом, начислится членство по тарифу, заведутся задачи внедрения");
    if (a.to === "left") confirm.push("Резидент потеряет доступ к боту и выйдет из групп");
    if (a.to === "rejected") confirm.push("Отказ — заявка уйдёт из работы");
    const show = ["to", "note", ...(a.to === "rejected" || a.to === "left" ? ["reason"] : []), ...(a.to === "meeting" ? ["meetingAt"] : []), ...(a.to === "left" ? ["leftAt"] : [])];
    return {
      title: "Перевод по воронке",
      facts: [{ label: a.kind === "user" ? "Резидент" : "Заявка", value: name(row) }, { label: "Сейчас", value: COLUMNS.find(c => c.key === from)?.label ?? from }],
      warnings, confirm, confirmLabel: `Перевести в «${live?.label ?? col.label}»`,
      outward: live?.notifyResident ? "Бот напишет человеку о новой стадии" : undefined,
      values: { kind: a.kind, id: a.id, to: a.to, reason: a.reason ?? "", note: a.note ?? "", meetingAt: toInput(meeting), leftAt: a.leftAt ?? "", _show: show },
    };
  },
  async exec(v) {
    // Заявку во «Внедрение» доска переводит как «оплачено» — так же и здесь
    const to = v.kind === "lead" && v.to === "onboarding" ? "paid" : v.to;
    const r = await callRoute(moveRoute, "POST", "/api/pipeline/move", {
      kind: v.kind, id: v.id, to, reason: str(v.reason) || undefined, note: str(v.note) || undefined,
      meetingAt: v.to === "meeting" ? (str(v.meetingAt) || undefined) : undefined, leftAt: v.to === "left" ? str(v.leftAt) || undefined : undefined,
    });
    if (!r.ok) return fail(r.error);
    const label = COLUMNS.find(c => c.dropTo === v.to)?.label ?? String(v.to);
    const card = r.data?.userId ? { kind: "user" as const, id: String(r.data.userId) } : { kind: v.kind as "lead" | "user", id: String(v.id) };
    return { ok: true, message: `Переведено в «${label}»`, open: { card, label: "Открыть карточку" }, memo: `${v.kind}:${v.id} → ${v.to}` };
  },
});

const assignPerson = write({
  name: "assign_person", sections: ["pipeline", "users"],
  about: "Передать заявку или резидента сотруднику (ответственный). Сотрудник получит уведомление",
  args: `{ "kind": "lead" | "user", "id": "…", "assigneeId": "id из list_staff" | "" (общий менеджер) }`,
  schema: z.object({ kind: z.enum(["lead", "user"]), id: z.string().min(1), assigneeId: z.string().nullable().optional() }),
  fields: async () => [{ key: "assigneeId", label: "Ответственный", type: "select", options: await staffOptions() }],
  async prepare(a) {
    const row = a.kind === "user"
      ? await prisma.user.findUnique({ where: { id: a.id }, select: { firstName: true, lastName: true } })
      : await prisma.lead.findUnique({ where: { id: a.id }, select: { firstName: true, lastName: true } });
    if (!row) return a.kind === "user" ? "Резидент не найден" : "Заявка не найдена";
    if (a.assigneeId && !(await prisma.user.findFirst({ where: { id: a.assigneeId, isStaff: true } }))) return "Сотрудник не найден — возьмите id из list_staff";
    const before = a.kind === "user"
      ? (await prisma.user.findUnique({ where: { id: a.id }, select: { assigneeId: true } }))?.assigneeId
      : (await prisma.lead.findUnique({ where: { id: a.id }, select: { assigneeId: true } }))?.assigneeId;
    if ((before ?? "") === (a.assigneeId ?? "")) return "Этот сотрудник уже ответственный";
    return { title: "Передать сотруднику", facts: [{ label: a.kind === "user" ? "Резидент" : "Заявка", value: name(row) }], warnings: [], confirmLabel: "Передать", values: { kind: a.kind, id: a.id, assigneeId: a.assigneeId ?? "", _before: before ?? "" } };
  },
  async exec(v) {
    const r = await callRoute(assignRoute, "POST", "/api/pipeline/assign", { kind: v.kind, id: v.id, assigneeId: v.assigneeId || null });
    if (!r.ok) return fail(r.error);
    return { ok: true, message: "Ответственный назначен", open: { card: { kind: v.kind as "lead" | "user", id: String(v.id) }, label: "Открыть карточку" }, undo: { kind: v.kind, id: v.id, assigneeId: v._before ?? "" } };
  },
  async undo({ kind, id, assigneeId }) {
    const r = await callRoute(assignRoute, "POST", "/api/pipeline/assign", { kind, id, assigneeId: assigneeId || null });
    return r.ok ? { ok: true, message: "Ответственный возвращён прежний" } : fail(r.error);
  },
});

// ── База знаний, рассылки, диалоги ──────────────────────────────────────────

const createArticle = write({
  name: "create_article", sections: ["knowledge"],
  about: "Добавить статью в базу знаний — резиденты читают её в боте",
  args: `{ "categoryId": "id из list_options knowledge_categories", "title": "…", "content": "…", "linkUrl"?: "https://…" }`,
  schema: z.object({ categoryId: z.string().min(1, "Нужен раздел"), title: z.string().trim().min(1, "Нужен заголовок").max(200), content: z.string().trim().min(1, "Нужен текст").max(20000), linkUrl: z.string().trim().url("Ссылка должна начинаться с https://").optional().or(z.literal("")) }),
  fields: async () => [
    { key: "categoryId", label: "Раздел", type: "select", required: true, options: (await prisma.knowledgeCategory.findMany({ orderBy: { order: "asc" } })).map(c => ({ value: c.id, label: c.name })) },
    { key: "title", label: "Заголовок", type: "text", required: true },
    { key: "linkUrl", label: "Ссылка", type: "text" },
    { key: "content", label: "Текст", type: "textarea", required: true },
  ],
  async prepare(a) {
    const cat = await prisma.knowledgeCategory.findUnique({ where: { id: a.categoryId } });
    if (!cat) return "Раздел базы знаний не найден — возьмите id из list_options knowledge_categories";
    return { title: "Статья в базу знаний", facts: [], warnings: [], outward: "Статья сразу станет видна резидентам в боте", confirmLabel: "Добавить статью", values: { categoryId: cat.id, title: a.title, content: a.content, linkUrl: a.linkUrl ?? "" } };
  },
  async exec(v) {
    const r = await callRoute(knowledgeRoute, "POST", "/api/knowledge", { type: "article", ...v, linkUrl: str(v.linkUrl) || null });
    if (!r.ok) return fail(r.error);
    return { ok: true, message: `Статья «${v.title}» добавлена`, open: { href: "/knowledge", label: "Открыть базу знаний" } };
  },
});

const createBroadcast = write({
  name: "create_broadcast", sections: ["broadcasts", "events"],
  about: "Запланировать рассылку через бота на конкретное время: всем резидентам или записавшимся на мероприятие. Мгновенную отправку ассистент не делает — только по расписанию, чтобы её можно было проверить и отменить",
  args: `{ "name": "внутреннее название", "message": "текст; можно <b>, <i>, <a href>", "audience": "all" | "event", "eventId"?: "…", "scheduledAt": "YYYY-MM-DDTHH:mm", "botId"?: "id из list_options bots" }`,
  schema: z.object({
    name: z.string().trim().min(1, "Нужно название").max(120), message: z.string().trim().min(1, "Нужен текст").max(4000),
    audience: z.enum(["all", "event"]), eventId: z.string().optional().nullable(), scheduledAt: z.string().min(1, "Нужно время отправки"), botId: z.string().optional().nullable(),
  }),
  fields: async () => [
    { key: "name", label: "Название", type: "text", required: true },
    { key: "audience", label: "Кому", type: "select", options: [{ value: "all", label: "Всем резидентам" }, { value: "event", label: "Записавшимся на мероприятие" }] },
    { key: "scheduledAt", label: "Когда отправить (МСК)", type: "datetime", required: true },
    { key: "botId", label: "Бот", type: "select", options: (await prisma.bot.findMany({ where: { enabled: true }, orderBy: { order: "asc" } })).map(b => ({ value: b.id, label: b.displayName || b.username || "бот" })) },
    { key: "message", label: "Текст", type: "textarea", required: true },
  ],
  async prepare(a) {
    const at = parseWhen(a.scheduledAt);
    if (!at) return `Время «${a.scheduledAt}» не понял — нужен формат YYYY-MM-DDTHH:mm`;
    if (at.getTime() < Date.now() + 5 * 60_000) return "Время отправки — не раньше чем через 5 минут: рассылку должно быть можно проверить";
    const facts: Array<{ label: string; value: string }> = [];
    if (a.audience === "event") {
      if (!a.eventId) return "Для рассылки записавшимся нужно мероприятие (eventId)";
      const e = await prisma.event.findUnique({ where: { id: a.eventId }, include: { _count: { select: { registrations: true } } } });
      if (!e) return "Мероприятие не найдено";
      facts.push({ label: "Мероприятие", value: `${e.title}, ${when(e.date)} — записано ${e._count.registrations}` });
    } else {
      facts.push({ label: "Получат", value: `${await prisma.user.count({ where: { status: "active", isDuplicate: false, telegramId: { not: null } } })} резидентов с Telegram` });
    }
    const bot = a.botId ? await prisma.bot.findUnique({ where: { id: a.botId } }) : await prisma.bot.findFirst({ where: { isPrimary: true } });
    if (!bot?.enabled) return "Бот не найден или выключен — выберите из list_options bots";
    return {
      title: "Рассылка по расписанию", facts, warnings: [], confirmLabel: "Запланировать",
      outward: `Уйдёт ${when(at)}. До отправки её можно поправить или отменить в «Рассылках»`,
      values: { name: a.name, message: a.message, audience: a.audience, eventId: a.eventId ?? "", scheduledAt: toInput(at), botId: bot.id },
    };
  },
  async exec(v) {
    const at = parseWhen(v.scheduledAt);
    if (!at || at.getTime() < Date.now() + 60_000) return fail("Время отправки уже прошло — поставьте новое");
    const r = await callRoute(broadcastRoute, "POST", "/api/broadcasts", {
      name: v.name, message: String(v.message ?? ""), recipientType: v.audience, eventId: v.audience === "event" ? v.eventId : null,
      scheduleType: "scheduled", scheduledAt: v.scheduledAt, botId: v.botId || undefined,
    });
    if (!r.ok) return fail(r.error);
    return { ok: true, message: `Рассылка «${v.name}» запланирована`, open: { href: "/broadcasts", label: "Открыть рассылки" }, memo: `запланирована broadcast:${r.data?.id}` };
  },
});

const replyDialog = write({
  name: "reply_dialog", sections: ["dialogs"],
  about: "Ответить резиденту в его диалоге с ботом от имени менеджера — сообщение уходит в Telegram сразу",
  args: `{ "userId"?: "id резидента", "dialogId"?: "id из recent_dialogs", "text": "…" }`,
  schema: z.object({ userId: z.string().optional(), dialogId: z.string().optional(), text: z.string().trim().min(1, "Пустое сообщение").max(4000) }),
  fields: () => [{ key: "text", label: "Сообщение", type: "textarea", required: true }],
  async prepare(a) {
    const d = a.dialogId
      ? await prisma.dialog.findUnique({ where: { id: a.dialogId }, include: { user: true } })
      : a.userId ? await prisma.dialog.findFirst({ where: { userId: a.userId }, orderBy: { updatedAt: "desc" }, include: { user: true } }) : null;
    if (!d) return a.userId ? "У этого резидента ещё нет диалога с ботом — написать первым бот не может" : "Укажите резидента или диалог";
    if (!d.user.telegramId) return "У резидента не указан Telegram ID";
    return {
      title: "Ответ в диалоге", facts: [{ label: "Кому", value: name(d.user) }], warnings: [], confirmLabel: "Отправить",
      outward: "Сообщение сразу уйдёт резиденту в Telegram с подписью «Менеджер»",
      values: { dialogId: d.id, userId: d.userId, text: a.text },
    };
  },
  async exec(v) {
    const r = await callRoute(replyRoute, "POST", "/api/dialogs/reply", { dialogId: v.dialogId, text: String(v.text ?? "") });
    if (!r.ok) return fail(r.error);
    return { ok: true, message: "Сообщение отправлено", open: { href: "/dialogs", label: "Открыть диалоги" } };
  },
});

export const NAV_TOOLS = [openPage, openCard, openTask] as unknown as NavTool[];

export const WRITE_TOOLS = [
  createTask, updateTask, commentTask, createEvent, updateEvent, registerResidents, addGuest,
  createResident, updateResident, moveStage, assignPerson, createArticle, createBroadcast, replyDialog,
] as unknown as WriteTool[];

export type { Who };
