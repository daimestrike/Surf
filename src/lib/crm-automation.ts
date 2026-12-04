/**
 * Автоматика воронки — то, что планировщик делает сам, без менеджера.
 *
 * Каждая функция идемпотентна: повторный запуск в тот же день ничего не шлёт
 * второй раз. Отметки «уже отправлено» хранятся в Task — так они видны в
 * карточке резидента, а не только в логах процесса.
 */

import { prisma } from "./prisma";
import { sendToTelegram } from "./tg-send";
import { daysLeft, formatUntil, days as daysWord } from "./membership";
import { mskParts } from "./msk";
import { notifyAdmin, columnForStage } from "./pipeline";
import { fetchCalendarEvents } from "./calendar";
import { notifyApp } from "./mobile/notify";

const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const fullName = (u: { firstName: string; lastName: string | null }) => `${u.firstName} ${u.lastName ?? ""}`.trim();

/** Номер календарного дня по МСК — чтобы «завтра» считалось по Москве, а не по UTC сервера */
function mskDay(d: Date): number {
  const p = mskParts(d);
  return Math.floor(Date.UTC(p.year, p.month, p.day) / 86_400_000);
}

/** Внедрение закончилось — резидент становится активным, куратор узнаёт об этом */
export async function finishOnboarding(now = new Date()): Promise<number> {
  const due = await prisma.user.findMany({
    where: { stage: "onboarding", onboardingUntil: { lte: now } },
    select: { id: true, firstName: true, lastName: true, assigneeId: true },
  });
  for (const u of due) {
    await prisma.user.update({ where: { id: u.id }, data: { stage: "active", stageChangedAt: now, onboardingUntil: null } });
    await prisma.stageLog.create({ data: { userId: u.id, from: "onboarding", to: "active", adminName: "планировщик", note: "Срок внедрения вышел" } });
    const open = await prisma.task.count({ where: { userId: u.id, kind: "onboarding", doneAt: null, forWhom: "manager" } });
    await notifyAdmin(u.assigneeId,
      `🎓 <b>${esc(fullName(u))}</b> — внедрение завершено, резидент переведён в активные.` +
      (open > 0 ? `\nНезакрытых шагов: ${open} — загляните в карточку.` : "")
    );
  }
  return due.length;
}

/**
 * Шаги внедрения, адресованные резиденту: бот пишет сам в назначенный день.
 * Пишет клубный бот — резидент уже в нём. Нет Telegram ID — ждём, задача остаётся.
 */
export async function sendResidentTasks(now = new Date()): Promise<number> {
  const tasks = await prisma.task.findMany({
    where: { forWhom: "resident", sentAt: null, doneAt: null, dueAt: { lte: now }, userId: { not: null } },
    include: { user: { select: { id: true, telegramId: true, status: true, stage: true, firstName: true } } },
    take: 100,
  });
  let sent = 0;
  for (const t of tasks) {
    const u = t.user!;
    if (!u.telegramId || u.status !== "active" || u.stage === "left") continue;
    if (!t.message.trim()) { await prisma.task.update({ where: { id: t.id }, data: { doneAt: now, sentAt: now } }); continue; }
    const r = await sendToTelegram(u.telegramId, t.message);
    if (r.ok) {
      await prisma.task.update({ where: { id: t.id }, data: { sentAt: now, doneAt: now } });
      sent++;
    } else {
      console.error(`[crm] шаг «${t.title}» для ${u.firstName} не ушёл: ${r.error}`);
    }
  }
  return sent;
}

/**
 * Утренний дайджест задач сотрудникам: что на сегодня и что просрочено.
 * Каждому — свои; задачи без ответственного — общему менеджеру.
 */
export async function sendTaskDigest(now = new Date()): Promise<number> {
  const endOfToday = new Date(now.getTime() + 86_400_000);
  const tasks = await prisma.task.findMany({
    where: { forWhom: "manager", doneAt: null, dueAt: { lte: endOfToday } },
    include: {
      user: { select: { id: true, firstName: true, lastName: true } },
      lead: { select: { id: true, firstName: true, lastName: true } },
    },
    orderBy: { dueAt: "asc" },
  });
  if (tasks.length === 0) return 0;

  const byAssignee = new Map<string | null, typeof tasks>();
  for (const t of tasks) byAssignee.set(t.assigneeId, [...(byAssignee.get(t.assigneeId) ?? []), t]);

  let sent = 0;
  for (const [assigneeId, list] of byAssignee) {
    const today = mskDay(now);
    const line = (t: (typeof list)[number]) => {
      const who = t.user ? fullName(t.user) : t.lead ? `${fullName(t.lead)} (заявка)` : "";
      const d = t.dueAt ? mskDay(t.dueAt) - today : 0;
      const when = d < 0 ? ` · просрочено на ${daysWord(d)}` : "";
      return `— ${esc(t.title)}${who ? ` · <i>${esc(who)}</i>` : ""}${when}`;
    };
    const overdue = list.filter(t => t.dueAt && mskDay(t.dueAt) < today);
    const todays = list.filter(t => !t.dueAt || mskDay(t.dueAt) >= today);
    const parts = [`📋 <b>Задачи на сегодня</b>`];
    if (todays.length) parts.push(todays.map(line).join("\n"));
    if (overdue.length) parts.push(`\n<b>Просрочено — ${overdue.length}</b>\n${overdue.map(line).join("\n")}`);
    parts.push(`\nВ панели: «Воронка» → карточка.`);
    const r = await notifyAdmin(assigneeId, parts.join("\n"));
    if (r.ok) sent++;
  }
  return sent;
}

/**
 * Напоминание резиденту об окончании членства. Только если владелец включил
 * это в настройках. Одно напоминание на каждый порог и каждый срок оплаты:
 * продлили — пороги обнуляются вместе с новой датой.
 */
export async function sendPaymentReminders(now = new Date()): Promise<number> {
  const settings = await prisma.botSettings.findUnique({ where: { id: "singleton" } });
  if (!settings?.remindResidentsAboutPayment) return 0;
  let thresholds: number[] = [];
  try { thresholds = (JSON.parse(settings.paymentReminderDays) as unknown[]).map(Number).filter(n => Number.isInteger(n) && n >= 0); } catch { /* пустой список — молчим */ }
  if (thresholds.length === 0) return 0;

  const maxDays = Math.max(...thresholds);
  const users = await prisma.user.findMany({
    where: {
      status: "active", isStaff: false, stage: { not: "left" }, telegramId: { not: null },
      paidUntil: { not: null, lte: new Date(now.getTime() + (maxDays + 1) * 86_400_000) },
    },
    include: { tariff: true },
  });

  let sent = 0;
  for (const u of users) {
    const left = daysLeft(u.paidUntil!, now);
    if (!thresholds.includes(left)) continue;
    const key = `payment:${u.paidUntil!.toISOString()}:${left}`;
    const dup = await prisma.task.findFirst({ where: { userId: u.id, kind: "payment_reminder", message: key } });
    if (dup) continue;

    const t = u.tariff;
    const how = t
      ? [t.paymentLink ? `Оплатить: ${t.paymentLink}` : "", t.paymentInfo].filter(Boolean).join("\n")
      : "";
    const text =
      `💳 <b>Членство в клубе заканчивается ${left === 0 ? "сегодня" : left === 1 ? "завтра" : `через ${daysWord(left)}`}</b> — ${formatUntil(u.paidUntil!)}.\n\n` +
      (t ? `Тариф «${esc(t.title)}» — ${t.price.toLocaleString("ru-RU")} ₽${t.period ? " " + esc(t.period) : ""}.\n` : "") +
      (how ? `${esc(how)}\n\n` : "\n") +
      `После оплаты пришлите чек сюда — менеджер продлит членство.`;
    const r = await sendToTelegram(u.telegramId!, text);
    await prisma.task.create({
      data: {
        userId: u.id, kind: "payment_reminder", forWhom: "resident",
        title: `Напоминание об оплате за ${left} дн.`, message: key,
        dueAt: now, sentAt: r.ok ? now : null, doneAt: r.ok ? now : null,
      },
    });
    if (r.ok) sent++;
  }
  return sent;
}

/**
 * Напоминание составу группы о завтрашней встрече.
 * Источники: мероприятия с выбранной группой и события внешнего календаря
 * с тегом группы в названии.
 */
export async function sendGroupMeetingReminders(now = new Date()): Promise<number> {
  const settings = await prisma.botSettings.findUnique({ where: { id: "singleton" } });
  if (settings && !settings.remindGroupMeetings) return 0;

  const tomorrow = mskDay(now) + 1;
  const groups = await prisma.clubGroup.findMany({
    where: { isActive: true },
    include: {
      memberships: { where: { to: null }, include: { user: { select: { id: true, telegramId: true, status: true, stage: true } } } },
      events: { where: { isActive: true, date: { gte: now, lte: new Date(now.getTime() + 2 * 86_400_000) } } },
    },
  });

  // События календаря — один запрос на всех
  let calendar: Awaited<ReturnType<typeof fetchCalendarEvents>> = null;
  if (groups.some(g => g.calendarTag)) {
    try { calendar = await fetchCalendarEvents(3, 100); } catch (e) { console.error("[crm] календарь недоступен:", (e as Error).message); }
  }

  const fmt = (d: Date) => d.toLocaleString("ru-RU", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });
  let sent = 0;

  for (const g of groups) {
    const meetings: Array<{ key: string; title: string; at: Date; place: string | null }> = [
      ...g.events.filter(e => mskDay(e.date) === tomorrow).map(e => ({ key: `event:${e.id}`, title: e.title, at: e.date, place: e.location })),
      ...(g.calendarTag && calendar
        ? calendar
            .filter(e => mskDay(new Date(e.start)) === tomorrow && e.title.toLowerCase().includes(g.calendarTag.toLowerCase()))
            .map(e => ({ key: `ics:${e.uid}`, title: e.title, at: new Date(e.start), place: e.location }))
        : []),
    ];
    for (const m of meetings) {
      const text =
        `📍 <b>Завтра встреча группы «${esc(g.name)}»</b>\n\n` +
        `${esc(m.title)}\n${fmt(m.at)}${m.place ? `\n${esc(m.place)}` : ""}`;
      for (const { user: u } of g.memberships) {
        if (!u.telegramId || u.status !== "active" || u.stage === "left") continue;
        const key = `group:${g.id}:${m.key}`;
        const dup = await prisma.task.findFirst({ where: { userId: u.id, kind: "group_reminder", message: key } });
        if (dup) continue;
        const r = await sendToTelegram(u.telegramId, text);
        await prisma.task.create({
          data: { userId: u.id, kind: "group_reminder", forWhom: "resident", title: `Напоминание: ${m.title}`, message: key, dueAt: now, sentAt: r.ok ? now : null, doneAt: now },
        });
        if (r.ok) sent++;
      }
    }
  }
  return sent;
}

/** Напоминание лиду и ответственному о завтрашней встрече с основателями */
export async function sendMeetingReminders(now = new Date()): Promise<number> {
  const tomorrow = mskDay(now) + 1;
  const leads = await prisma.lead.findMany({
    where: { status: "meeting", meetingAt: { gte: now, lte: new Date(now.getTime() + 2 * 86_400_000) } },
    include: { assignee: true },
  });
  let sent = 0;
  for (const l of leads) {
    if (mskDay(l.meetingAt!) !== tomorrow) continue;
    const key = `meeting:${l.meetingAt!.toISOString()}`;
    const dup = await prisma.task.findFirst({ where: { leadId: l.id, kind: "meeting_reminder", message: key } });
    if (dup) continue;
    const when = l.meetingAt!.toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });
    // Кому напоминать — по настройке колонки «встреча». Резиденту по умолчанию
    // не пишем: встреча с основателями — внутренняя кухня клуба
    const column = await columnForStage("meeting");
    const r = column?.notifyResident
      ? await sendToTelegram(l.telegramId, `📅 Напоминаем: завтра, ${when} по Москве — встреча. До встречи!`, l.botId)
      : { ok: false };
    if (column?.notifyStaff ?? true) {
      await notifyAdmin(l.assigneeId, `📅 Завтра ${esc(column?.label ?? "встреча")}: <b>${esc(fullName(l))}</b>, ${when}.`);
    }
    await prisma.task.create({ data: { leadId: l.id, kind: "meeting_reminder", forWhom: "resident", title: "Напоминание о встрече", message: key, dueAt: now, sentAt: r.ok ? now : null, doneAt: now } });
    if (r.ok) sent++;
  }
  return sent;
}

/**
 * Напоминания записавшимся о мероприятии.
 *
 * Два момента: накануне вечером («завтра в 10:00, адрес») и за два часа
 * («уже сегодня, через два часа»). Записался — и до самого события тишина:
 * так было раньше, и явка держалась на памяти людей. Общий выключатель — в
 * настройках CRM, отдельному резиденту можно выключить в его карточке.
 *
 * `mode: "tomorrow"` — вечерний проход по завтрашним; `"soon"` — частый проход
 * по тем, что начнутся в ближайшие два часа. Один ключ на пару «человек +
 * событие + момент», поэтому ни один проход не пишет дважды.
 */
export async function sendEventReminders(mode: "tomorrow" | "soon", now = new Date()): Promise<number> {
  const settings = await prisma.botSettings.findUnique({ where: { id: "singleton" } });
  if (settings && !settings.remindEventParticipants) return 0;

  const windowEnd = mode === "tomorrow"
    ? new Date(now.getTime() + 2 * 86_400_000)
    : new Date(now.getTime() + 2 * 3_600_000);
  const events = await prisma.event.findMany({
    // Отменённое не напоминаем — иначе люди поедут на несостоявшуюся встречу
    where: { isActive: true, status: { not: "cancelled" }, date: { gt: now, lte: windowEnd } },
    include: {
      registrations: {
        where: { status: "paid" },
        include: { user: { select: { id: true, telegramId: true, status: true, stage: true, isStaff: true, eventRemindersOff: true } } },
      },
    },
  });
  const tomorrow = mskDay(now) + 1;

  let sent = 0;
  for (const e of events) {
    if (mode === "tomorrow" && mskDay(e.date) !== tomorrow) continue;
    // Про завтрашнее уже писали вечером — за два часа пишем только если событие
    // сегодня, иначе человек получит два сообщения подряд про одно и то же
    if (mode === "soon" && mskDay(e.date) !== mskDay(now)) continue;

    const when = e.date.toLocaleString("ru-RU", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });
    const time = e.date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });
    const text = mode === "tomorrow"
      ? `📅 <b>Напоминаем: завтра — ${esc(e.title)}</b>\n\n${esc(when)}${e.location ? `\n📍 ${esc(e.location)}` : ""}\n\nЖдём вас! Если планы изменились — напишите менеджеру, место освободится для другого резидента.`
      : `⏰ <b>Через два часа — ${esc(e.title)}</b>\n\nСегодня в ${time}${e.location ? `\n📍 ${esc(e.location)}` : ""}\n\nДо встречи!`;

    for (const { user: u } of e.registrations) {
      if (u.status !== "active" || u.stage === "left" || u.eventRemindersOff) continue;
      const key = `event:${e.id}:${mode}`;
      // В приложение — независимо от Telegram; повтор отсекает ключ уведомления
      const inApp = await notifyApp(u.id, {
        kind: "event",
        title: mode === "tomorrow" ? `Завтра — ${e.title}` : `Через два часа — ${e.title}`,
        body: mode === "tomorrow" ? `${when}${e.location ? ` · ${e.location}` : ""}` : `Сегодня в ${time}${e.location ? ` · ${e.location}` : ""}`,
        link: `event:${e.id}`,
        dedupeKey: key,
      });
      if (!u.telegramId) { if (inApp) sent++; continue; }
      const dup = await prisma.task.findFirst({ where: { userId: u.id, kind: "event_reminder", message: key } });
      if (dup) continue;
      const r = await sendToTelegram(u.telegramId, text);
      await prisma.task.create({
        data: {
          userId: u.id, kind: "event_reminder", forWhom: "resident",
          title: `Напоминание о «${e.title}» (${mode === "tomorrow" ? "накануне" : "за 2 часа"})`,
          message: key, dueAt: now, sentAt: r.ok ? now : null, doneAt: now,
        },
      });
      if (r.ok) sent++;
    }
  }
  return sent;
}
