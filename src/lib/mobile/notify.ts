import { prisma } from "../prisma";
import { appUserIds } from "./presence";
import { pushConfigured, sendPush, type PushResult } from "./fcm";
import { rustoreConfigured, sendRuStorePush } from "./rustore";
import { APNS_DEV_PREFIX, apnsConfigured, sendApns } from "./apns";

/**
 * Уведомления в приложение клуба — рядом с сообщениями бота в Telegram.
 *
 * Уведомление сохраняется только тем, у кого есть живой вход в приложение.
 * Дальше два пути, и оба ведут к одной записи:
 *  - push через Firebase, RuStore или Apple (что настроено) — приходит сразу;
 *  - приложение само спрашивает сервер раз в ~15 минут — для телефонов без
 *    сервисов Google и на случай, если push потерялся.
 * Телефон показывает каждую запись один раз — по её id.
 *
 * Сбой уведомлений никогда не ломает основное действие: всё ловится здесь.
 */

export type NoteKind = "chat" | "event" | "news";

export interface AppNote {
  kind: NoteKind;
  title: string;
  body?: string;
  /** chat | event:<id> | feed | surveys | survey:<id> | coffee | membership */
  link?: string;
  /** Одно и то же (напоминание, рассылка) человек получит один раз */
  dedupeKey?: string;
}

const KEEP_DAYS = 60;
let lastCleanup = 0;

/** Текст из HTML бота: без тегов и сущностей, в одну-две строки */
export function plainText(html: string, max = 300): string {
  const text = html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
  return text.length > max ? text.slice(0, max - 1).trimEnd() + "…" : text;
}

/** Отправить уведомление в приложение. Возвращает, скольким людям оно записано */
export async function notifyApp(userIds: string | string[], note: AppNote): Promise<number> {
  try {
    const ids = [...new Set(Array.isArray(userIds) ? userIds : [userIds])].filter(Boolean);
    const withApp = await appUserIds(ids);
    if (withApp.size === 0) return 0;

    const title = plainText(note.title, 120);
    const body = plainText(note.body ?? "", 400);
    const created: Array<{ id: string; userId: string }> = [];
    for (const userId of withApp) {
      try {
        const row = await prisma.appNotification.create({
          data: { userId, kind: note.kind, title, body, link: note.link ?? "", dedupeKey: note.dedupeKey ?? null },
          select: { id: true, userId: true },
        });
        created.push(row);
      } catch (e) {
        // Такое уведомление у человека уже есть (тот же ключ) — повторно не шлём
        if ((e as { code?: string }).code !== "P2002") console.error("[notify] не сохранено:", (e as Error).message);
      }
    }
    if (created.length > 0) await push(created, { kind: note.kind, title, body, link: note.link ?? "" });
    cleanup();
    return created.length;
  } catch (e) {
    console.error("[notify] сбой:", (e as Error).message);
    return 0;
  }
}

/** Толчок на все телефоны, где человек вошёл: через Firebase, RuStore и/или Apple */
async function push(rows: Array<{ id: string; userId: string }>, note: { kind: string; title: string; body: string; link: string }) {
  const fcm = pushConfigured();
  const ru = rustoreConfigured();
  const apns = apnsConfigured();
  if (!fcm && !ru && !apns) return;
  const sessions = await prisma.appSession.findMany({
    where: {
      userId: { in: rows.map(r => r.userId) }, revokedAt: null, expiresAt: { gt: new Date() },
      OR: [{ pushToken: { not: null } }, { rustoreToken: { not: null } }, { apnsToken: { not: null } }],
    },
    select: { id: true, userId: true, pushToken: true, rustoreToken: true, apnsToken: true },
  });
  const idOf = new Map(rows.map(r => [r.userId, r.id]));
  const drop = (id: string, field: TokenField) => (r: PushResult) => {
    if (r === "invalid_token") return prisma.appSession.update({ where: { id }, data: { [field]: null } }).catch(() => {});
  };
  // Телефон с обоими сервисами получит два толчка — покажет один раз, по id уведомления
  await Promise.all(sessions.flatMap(s => {
    const data = { id: idOf.get(s.userId)!, ...note };
    const jobs: Promise<unknown>[] = [];
    if (fcm && s.pushToken) jobs.push(sendPush(s.pushToken, data).then(drop(s.id, "pushToken")));
    if (ru && s.rustoreToken) jobs.push(sendRuStorePush(s.rustoreToken, data).then(drop(s.id, "rustoreToken")));
    if (apns && s.apnsToken) jobs.push(sendApns(s.apnsToken, data).then(drop(s.id, "apnsToken")));
    return jobs;
  }));
}

/** Старые уведомления не копим — раз в сутки на процесс */
function cleanup() {
  if (Date.now() - lastCleanup < 86_400_000) return;
  lastCleanup = Date.now();
  prisma.appNotification.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - KEEP_DAYS * 86_400_000) } } })
    .catch(e => console.error("[notify] очистка:", (e as Error).message));
}

/**
 * Новые уведомления для телефона. Без after — только отметка «с этого места»:
 * человек, впервые вошедший в приложение, не получит пачку старых уведомлений.
 */
export async function notificationsSince(userId: string, after: string) {
  const since = after ? new Date(after) : null;
  if (!since || Number.isNaN(since.getTime())) return { items: [], cursor: new Date().toISOString() };
  const items = await prisma.appNotification.findMany({
    where: { userId, createdAt: { gt: since } },
    orderBy: { createdAt: "asc" },
    take: 30,
    select: { id: true, kind: true, title: true, body: true, link: true, createdAt: true },
  });
  const cursor = items.length ? items[items.length - 1].createdAt.toISOString() : since.toISOString();
  return { items: items.map(n => ({ ...n, createdAt: n.createdAt.toISOString() })), cursor };
}

type TokenField = "pushToken" | "rustoreToken" | "apnsToken";
export type PushProvider = "fcm" | "rustore" | "apns" | "apns_sandbox";

/** Что пришло в запросе от телефона → провайдер; неизвестное — Firebase, как было до iPhone */
export function pushProvider(value: unknown): PushProvider {
  return value === "rustore" || value === "apns" || value === "apns_sandbox" ? value : "fcm";
}

/**
 * Телефон сообщил свой push-токен. Тот же токен у других входов (переустановка) — снимаем.
 * push: true — сервер умеет слать этому телефону сам, и приложению не нужно
 * дублировать уведомления, которые оно забирает с сервера.
 */
export async function savePushToken(sessionId: string, token: string, provider: PushProvider = "fcm") {
  const field: TokenField = provider === "rustore" ? "rustoreToken" : provider.startsWith("apns") ? "apnsToken" : "pushToken";
  const raw = token.trim().slice(0, 4096);
  const clean = raw && provider === "apns_sandbox" ? APNS_DEV_PREFIX + raw : raw;
  const live = provider === "rustore" ? rustoreConfigured() : provider.startsWith("apns") ? apnsConfigured() : pushConfigured();
  if (!clean) {
    await prisma.appSession.update({ where: { id: sessionId }, data: { [field]: null } });
    return { ok: true, push: false };
  }
  await prisma.appSession.updateMany({ where: { [field]: clean, id: { not: sessionId } }, data: { [field]: null } });
  await prisma.appSession.update({ where: { id: sessionId }, data: { [field]: clean } });
  return { ok: true, push: live };
}
