import { denyUnlessSection, getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { withEventSeats, ensureEventSeats, RegistrationError } from "@/lib/event-registration";
import { formatMsk } from "@/lib/msk";
import { sendToTelegram } from "@/lib/tg-send";
import { notifyApp } from "@/lib/mobile/notify";

/**
 * Ручная запись резидентов на мероприятие.
 *
 * До этого участник мог появиться только сам, через бота. Но половина записей
 * случается не в боте: человек сказал на встрече, написал в личку, оплатил
 * наличными. Менеджеру оставалось либо просить резидента «нажмите в боте», либо
 * вести список участников где-то ещё — и тогда счётчик мест в панели врал.
 *
 * Пишем сразу пачкой: добавлять по одному десяток человек после общего сбора —
 * это десять кругов «найти → выбрать → сохранить».
 */

/** Экранируем всё, что попадёт в HTML-сообщение Telegram */
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const STATUSES = ["paid", "pending"] as const;
type Status = (typeof STATUSES)[number];

export async function POST(req: NextRequest) {
  const sectionDenied = await denyUnlessSection("events");
  if (sectionDenied) return sectionDenied;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const eventId = String(body.eventId ?? "").trim();
  const userIds: string[] = Array.isArray(body.userIds)
    ? [...new Set<string>(body.userIds.map((v: unknown) => String(v)))]
    : [];
  // Пришёл без записи: вносят после начала — сразу «был», мест не занимает,
  // уведомление «вы записаны» человеку ни к чему
  const walkIn = body.walkIn === true;
  const status: Status = walkIn ? "paid" : STATUSES.includes(body.status) ? body.status : "paid";
  const notify = !walkIn && body.notify !== false;
  // Менеджер осознанно записывает сверх лимита мест
  const overLimit = body.overLimit === true;

  if (!eventId) return NextResponse.json({ error: "Не указано мероприятие" }, { status: 400 });
  if (userIds.length === 0) return NextResponse.json({ error: "Не выбрано ни одного резидента" }, { status: 400 });

  const name = (u: { firstName: string; lastName: string | null }) => `${u.firstName} ${u.lastName ?? ""}`.trim();
  let result;
  try {
    result = await withEventSeats(eventId, async (tx, event) => {
      const users = await tx.user.findMany({ where: { id: { in: userIds } } });
      if (users.length === 0) throw new RegistrationError("Резиденты не найдены", 404);

      const existing = await tx.eventRegistration.findMany({
        where: { eventId, userId: { in: users.map((u) => u.id) } },
      });
      const byUser = new Map(existing.map((r) => [r.userId, r]));

      const skipped: Array<{ name: string; reason: string }> = [];
      const willChange = users.filter((u) => {
        if (u.status === "blocked") {
          skipped.push({ name: name(u), reason: "карточка заблокирована" });
          return false;
        }
        const reg = byUser.get(u.id);
        if (walkIn) {
          if (reg?.status === "paid" && reg.attended === true) {
            skipped.push({ name: name(u), reason: reg.walkIn ? "уже среди пришедших без записи" : "записывался и уже отмечен «был»" });
            return false;
          }
          return true;
        }
        if (reg && reg.status === status) {
          skipped.push({ name: name(u), reason: status === "paid" ? "уже в списке участников" : "уже ждёт подтверждения" });
          return false;
        }
        return true;
      });

      if (status === "paid" && !walkIn) {
        const adding = willChange.filter(u => byUser.get(u.id)?.status !== "paid").length;
        await ensureEventSeats(tx, event, adding, overLimit);
      }

      const added: string[] = [];
      const updated: string[] = [];

      for (const user of willChange) {
        const reg = byUser.get(user.id);
        if (walkIn) {
          // Записывался (даже если не подтвердили или отклонили) — это не «без записи»:
          // просто отмечаем, что пришёл. Иначе — новая запись с пометкой walkIn
          if (reg) {
            await tx.eventRegistration.update({ where: { id: reg.id }, data: { status: "paid", attended: true } });
            updated.push(`${name(user)} — записывался, отмечен «был»`);
          } else {
            await tx.eventRegistration.create({ data: { userId: user.id, eventId, status: "paid", attended: true, walkIn: true } });
            added.push(name(user));
          }
          continue;
        }
        if (reg) {
          // Заявка уже была — например, человек нажал в боте и ждал подтверждения.
          // Второй записи быть не может: пара «резидент + мероприятие» уникальна
          await tx.eventRegistration.update({ where: { id: reg.id }, data: { status } });
          updated.push(name(user));
        } else {
          await tx.eventRegistration.create({ data: { userId: user.id, eventId, status } });
          added.push(name(user));
        }
      }

      return { event, willChange, skipped, added, updated };
    });
  } catch (error) {
    if (!(error instanceof RegistrationError)) throw error;
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  const { event, willChange, skipped, added, updated } = result;

  // Уведомление резидентам — по галочке менеджера, а не само собой: записывают
  // и «задним числом», когда мероприятие уже прошло
  let notified = 0;
  const notifyErrors: string[] = [];

  if (notify) {
    const date = formatMsk(event.date, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
    const where = event.location ? `\n📍 ${esc(event.location)}` : "";
    const text =
      status === "paid"
        ? `✅ <b>Вы записаны</b>\n\n📌 ${esc(event.title)}\n🗓 ${date}${where}\n\n` +
          `Менеджер добавил вас в список участников. До встречи!`
        : `📝 <b>Вас записали на мероприятие</b>\n\n📌 ${esc(event.title)}\n🗓 ${date}${where}\n\n` +
          `Участие подтвердится после оплаты — менеджер свяжется с вами.`;

    for (const user of willChange) {
      const inApp = await notifyApp(user.id, {
        kind: "event",
        title: status === "paid" ? "Вы записаны" : "Вас записали на мероприятие",
        body: `${event.title} · ${date}${status === "paid" ? "" : ". Участие подтвердится после оплаты"}`,
        link: `event:${event.id}`,
      });
      // Резидент без Telegram ID ещё не подтвердил себя в боте — писать некуда
      if (!user.telegramId) {
        if (inApp) { notified += 1; continue; }
        notifyErrors.push(`${name(user)} — ещё не подтвердил себя в боте`);
        continue;
      }
      const res = await sendToTelegram(user.telegramId, text);
      if (res.ok) notified += 1;
      else notifyErrors.push(`${name(user)} — ${res.error ?? "Telegram не принял сообщение"}`);
    }
  }

  return NextResponse.json({ added, updated, skipped, notified, notifyErrors });
}
