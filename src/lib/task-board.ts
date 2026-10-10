import { prisma } from "./prisma";
import { sendToTelegram } from "./tg-send";
import type { TaskScope } from "./tasks";
import { REF_RE } from "./task-ref-format";

/**
 * Доска задач: доски → колонки → карточки, как в YouGile.
 *
 * Задачи заводит не только человек: внедрение, напоминания об оплате и
 * предложения кофе создаёт автоматика, и про доски она не знает. Такие задачи
 * без доски и колонки лежат на первой доске — в первой колонке, а выполненные
 * в колонке «готово». Поэтому раскладка карточек считается здесь, а не
 * хранится как есть.
 */

export const DEFAULT_COLUMNS = [
  { name: "Сделать", isDone: false },
  { name: "В работе", isDone: false },
  { name: "Готово", isDone: true },
] as const;

/** Доски с колонками. Пустая база получает первую доску сама */
export async function listBoards() {
  const boards = await prisma.taskBoard.findMany({
    orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    include: { columns: { orderBy: { order: "asc" } } },
  });
  if (boards.length) return boards;
  await createBoard("Задачи клуба");
  return prisma.taskBoard.findMany({
    orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    include: { columns: { orderBy: { order: "asc" } } },
  });
}

export async function createBoard(name: string) {
  const last = await prisma.taskBoard.findFirst({ orderBy: { order: "desc" }, select: { order: true } });
  return prisma.taskBoard.create({
    data: {
      name,
      order: (last?.order ?? -1) + 1,
      columns: { create: DEFAULT_COLUMNS.map((c, i) => ({ ...c, order: i })) },
    },
    include: { columns: { orderBy: { order: "asc" } } },
  });
}

type Column = { id: string; boardId: string; isDone: boolean; order: number };
type Placed = { boardId: string | null; columnId: string | null; doneAt: Date | string | null };

/**
 * В какой колонке показать задачу. Сохранённая колонка — если она есть на этой
 * доске и согласна с «выполнено»: отметку могли поставить в карточке резидента,
 * не трогая доску, и тогда задача уходит в «готово» сама
 */
export function columnOf(task: Placed, columns: Column[]): string | null {
  const own = columns.find(c => c.id === task.columnId);
  const done = !!task.doneAt;
  if (own && own.isDone === done) return own.id;
  const sorted = [...columns].sort((a, b) => a.order - b.order);
  return (sorted.find(c => c.isDone === done) ?? sorted[0])?.id ?? null;
}

/** Задача видна на доске: своя доска или, без доски, — первая */
export function onBoard(task: { boardId: string | null }, boardId: string, defaultBoardId: string): boolean {
  return task.boardId ? task.boardId === boardId : boardId === defaultBoardId;
}

/**
 * Перенос карточки: в колонку и на место в ней. Порядок всей колонки пишем
 * заново по присланному списку — так не нужно изобретать дробные позиции.
 * Колонка «готово» ставит отметку выполнения, уход из неё — снимает
 */
export async function moveTask(taskId: string, columnId: string, orderedIds: string[], by = "") {
  const column = await prisma.taskColumn.findUnique({ where: { id: columnId } });
  if (!column) throw new Error("Колонка не найдена");
  const task = await prisma.task.findUnique({ where: { id: taskId }, select: { doneAt: true } });
  if (!task) throw new Error("Задача не найдена");
  const ids = orderedIds.includes(taskId) ? orderedIds : [...orderedIds, taskId];
  await prisma.$transaction([
    prisma.task.update({
      where: { id: taskId },
      data: {
        boardId: column.boardId, columnId,
        doneAt: column.isDone ? (task.doneAt ?? new Date()) : null,
        ...(column.isDone && !task.doneAt ? { doneBy: by } : {}),
        ...(!column.isDone ? { doneBy: "" } : {}),
      },
    }),
    // Соседи тоже закрепляются в колонке: задачи автоматики стояли в ней
    // «по умолчанию», без columnId, и без этого порядок бы не сохранился
    ...ids.filter(id => id !== taskId).map(id => prisma.task.updateMany({
      where: { id, doneAt: column.isDone ? { not: null } : null },
      data: { position: ids.indexOf(id), columnId, boardId: column.boardId },
    })),
    prisma.task.update({ where: { id: taskId }, data: { position: ids.indexOf(taskId) } }),
  ]);
}

/** Удаление колонки: её карточки уходят в первую оставшуюся колонку доски */
export async function deleteColumn(columnId: string) {
  const column = await prisma.taskColumn.findUnique({ where: { id: columnId } });
  if (!column) return;
  const rest = await prisma.taskColumn.findMany({ where: { boardId: column.boardId, id: { not: columnId } }, orderBy: { order: "asc" } });
  if (!rest.length) throw new Error("На доске должна остаться хотя бы одна колонка");
  await prisma.$transaction([
    prisma.task.updateMany({ where: { columnId }, data: { columnId: rest[0].id, ...(rest[0].isDone ? {} : { doneAt: null }) } }),
    prisma.taskColumn.delete({ where: { id: columnId } }),
  ]);
}

/** Удаление доски: задачи не теряются — переезжают на первую доску */
export async function deleteBoard(boardId: string) {
  const boards = await prisma.taskBoard.findMany({ orderBy: [{ order: "asc" }, { createdAt: "asc" }], select: { id: true } });
  if (boards.length <= 1) throw new Error("Последнюю доску удалить нельзя");
  await prisma.$transaction([
    prisma.task.updateMany({ where: { boardId }, data: { boardId: null, columnId: null } }),
    prisma.taskBoard.delete({ where: { id: boardId } }),
  ]);
}

/** Дата и время срока: ISO или «ГГГГ-ММ-ДДTчч:мм» по МСК из поля формы */
export function parseDue(v: unknown): Date | null {
  if (!v) return null;
  const s = String(v);
  const d = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s) ? new Date(`${s}:00+03:00`) : /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T21:00:00+03:00`) : new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

export const PRIORITIES = ["urgent", "normal", "low"] as const;
export const parsePriority = (v: unknown) => (PRIORITIES as readonly string[]).includes(String(v)) ? String(v) : null;

// ── Отсылки @ ─────────────────────────────────────────────────────────────────

/**
 * Отсылка в тексте: @[подпись](/путь). Путь — внутренний адрес панели:
 * резидент (/users/…), страница (/broadcasts), фильтр (/users?due=expiring).
 * Внешние ссылки так не пишутся — только адреса, начинающиеся с «/»
 */
export { REF_RE } from "./task-ref-format";

export function parseRefs(text: string): Array<{ label: string; href: string }> {
  return [...String(text ?? "").matchAll(REF_RE)].map(m => ({ label: m[1], href: m[2] }));
}

/** Сотрудники, упомянутые в тексте: отсылки на карточки /users/<id> с отметкой «сотрудник» */
export async function mentionedStaff(text: string): Promise<Array<{ id: string; telegramId: string | null }>> {
  const ids = [...new Set(parseRefs(text).map(r => /^\/users\/([A-Za-z0-9_-]+)$/.exec(r.href)?.[1]).filter(Boolean) as string[])];
  if (!ids.length) return [];
  return prisma.user.findMany({ where: { id: { in: ids }, isStaff: true }, select: { id: true, telegramId: true } });
}

/** Упомянутых сотрудников — в участники задачи, чтобы задача была у них на виду */
export async function addMembers(taskId: string, userIds: string[]) {
  for (const userId of new Set(userIds)) {
    await prisma.taskMember.upsert({ where: { taskId_userId: { taskId, userId } }, create: { taskId, userId }, update: {} });
  }
}

const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Текст с отсылками — для Telegram: «@[Иван](/users/1)» → «Иван» */
export const plainRefs = (text: string) => String(text ?? "").replace(REF_RE, (_m, label: string) => label);

/**
 * Сообщить сотрудникам, что их упомянули. Только тем, у кого есть Telegram:
 * упоминание — не задача, и слать его общему менеджеру вместо адресата незачем
 */
export async function notifyMentioned(
  staff: Array<{ id: string; telegramId: string | null }>, task: { id: string; title: string }, text: string, author: string,
) {
  const base = (process.env.PANEL_URL || process.env.NEXTAUTH_URL || "").replace(/\/$/, "");
  const link = base ? `\n${base}/tasks?task=${task.id}` : "";
  const quote = plainRefs(text).slice(0, 600);
  for (const s of staff) {
    if (!s.telegramId) continue;
    const msg = `💬 <b>${esc(author || "Коллега")}</b> упомянул вас в задаче «${esc(task.title)}»${quote ? `:\n${esc(quote)}` : ""}${link}`;
    try { await sendToTelegram(s.telegramId, msg); } catch { /* доставка не критична */ }
  }
}

// ── Кто что видит ─────────────────────────────────────────────────────────────

/**
 * Ассистент видит задачи, где его сотрудник — ответственный или участник.
 * Супер-админ — все
 */
export function visibleWhere(scope: TaskScope) {
  if (scope.all) return {};
  if (!scope.staff) return { id: "__none__" };
  return { OR: [{ assigneeId: scope.staff.id }, { members: { some: { userId: scope.staff.id } } }] };
}

/**
 * «Мои задачи»: где я ответственный или участник (через сотрудника, к
 * которому привязан аккаунт) или которые я поставил сам
 */
export function mineWhere(session: { id: string }, scope: TaskScope) {
  const or: Record<string, unknown>[] = [{ createdById: session.id }];
  if (scope.staff) or.push({ assigneeId: scope.staff.id }, { members: { some: { userId: scope.staff.id } } });
  return { OR: or };
}

export async function canTouch(scope: TaskScope, taskId: string): Promise<boolean> {
  if (scope.all) return true;
  if (!scope.staff) return false;
  const n = await prisma.task.count({ where: { id: taskId, ...visibleWhere(scope) } });
  return n > 0;
}
