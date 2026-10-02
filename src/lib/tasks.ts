import { prisma } from "./prisma";
import { notifyAdmin } from "./pipeline";
import { adminNameOf } from "./admin-name";

const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Сообщить сотруднику в Telegram, что на него повесили задачу.
 * Сотрудники живут в боте, а не в панели — без этого задача лежит незамеченной.
 * Ошибка доставки не ломает создание задачи: её видно в разделе «Задачи».
 */
export async function notifyTaskAssignee(taskId: string, session: { id: string; email: string } | null): Promise<void> {
  const t = await prisma.task.findUnique({
    where: { id: taskId },
    include: { user: { select: { firstName: true, lastName: true } }, lead: { select: { firstName: true, lastName: true } } },
  });
  if (!t?.assigneeId) return;
  const who = t.user ?? t.lead;
  const about = who ? `\n${t.user ? "Резидент" : "Заявка"}: ${esc(`${who.firstName} ${who.lastName ?? ""}`.trim())}` : "";
  const due = t.dueAt ? `\nСрок: ${t.dueAt.toLocaleDateString("ru-RU", { day: "numeric", month: "long", timeZone: "Europe/Moscow" })}` : "";
  const by = await adminNameOf(session);
  const text = `📌 <b>Вам задача</b>\n${esc(t.title)}${t.message ? `\n${esc(t.message)}` : ""}${about}${due}${by ? `\nОт: ${esc(by)}` : ""}`;
  try { await notifyAdmin(t.assigneeId, text); } catch { /* доставка не критична */ }
}

/**
 * Что из задач видит аккаунт панели.
 * Супер-админ — всё. Ассистент — только задачи сотрудника, к которому привязан
 * его аккаунт (Admin.staffUserId); без привязки не видит ничего и получает
 * подсказку, к кому идти.
 */
export interface TaskScope {
  role: string;
  all: boolean;
  /** Сотрудник ассистента; null — не привязан */
  staff: { id: string; name: string } | null;
}

export async function taskScope(session: { id: string; role: string }): Promise<TaskScope> {
  if (session.role === "super_admin") return { role: session.role, all: true, staff: null };
  const admin = await prisma.admin.findUnique({
    where: { id: session.id },
    select: { staff: { select: { id: true, firstName: true, lastName: true } } },
  });
  const s = admin?.staff;
  return { role: session.role, all: false, staff: s ? { id: s.id, name: `${s.firstName} ${s.lastName ?? ""}`.trim() } : null };
}
