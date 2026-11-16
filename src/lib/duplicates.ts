import { prisma } from "./prisma";

/**
 * Возможные дубли карточек и какую из них оставить.
 *
 * Откуда дубли: менеджер завёл карточку из таблицы (имя, телефон, оплата, ИНН),
 * а Telegram ID туда не внести — его знает только сам Telegram. Человек потом
 * пишет боту, бот его по карточке не узнаёт и заводит вторую, уже с ID.
 *
 * Кого оставить — решаем по порядку:
 *   1. Есть Telegram ID — по нему бот узнаёт человека. Без ID карточка для бота
 *      немая, а сотрудники ID руками не заносят.
 *   2. Последняя активность — писал боту, записывался, платил.
 *   3. Заполненность — сколько полей и истории на карточке.
 * Пустое у оставшейся дополнится из удаляемой (lib/merge-users), так что
 * телефон, оплата и ИНН из таблицы не теряются.
 *
 * Две карточки с разными Telegram ID — это два аккаунта, то есть, как правило,
 * два человека с одинаковым именем. Их дублями не считаем.
 */

export interface DupCard {
  id: string;
  firstName: string;
  lastName: string | null;
  telegramId: string | null;
  username: string | null;
  phone: string | null;
  phoneDigits: string | null;
  source: string;
  isStaff: boolean;
  isDuplicate: boolean;
  createdAt: Date;
  /** Последнее, что человек сделал сам: сообщение боту, запись, оплата */
  lastActivity: Date | null;
  /** Сколько полей карточки заполнено (из FILLED_FIELDS) */
  filled: number;
  registrations: number;
  payments: number;
  paidUntil: Date | null;
}

export interface DupGroup {
  cards: DupCard[];
  /** Какую оставить */
  keepId: string;
  /** Почему именно её — коротко, для подсказки */
  keepWhy: string;
  /** Совпали @username или телефон — это точно один человек. Иначе только имя: проверьте глазами */
  sure: boolean;
  /** По чему нашли: username, phone, name */
  matchedBy: Array<"username" | "phone" | "name">;
}

/** Поля, по которым судим о заполненности карточки */
export const FILLED_FIELDS = [
  "telegramId", "username", "lastName", "phone", "bizField", "bizDescription", "about", "mmGroup",
  "legalType", "legalName", "inn", "contractFile", "invoiceFile", "paidUntil", "tariffId", "joinedAt", "notes",
] as const;

export const normUsername = (u: string | null | undefined) => {
  const v = String(u ?? "").trim().replace(/^@/, "").toLowerCase();
  return v || null;
};

const normName = (first: string, last: string | null) => {
  const v = `${first} ${last ?? ""}`.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();
  return v || null;
};

/** Чем выше — тем скорее оставляем. Сравниваем по порядку: ID → активность → заполненность → давность */
function better(a: DupCard, b: DupCard): number {
  if (!!a.telegramId !== !!b.telegramId) return a.telegramId ? -1 : 1;
  const ta = a.lastActivity?.getTime() ?? 0, tb = b.lastActivity?.getTime() ?? 0;
  if (ta !== tb) return tb - ta;
  const fa = a.filled + a.registrations + a.payments, fb = b.filled + b.registrations + b.payments;
  if (fa !== fb) return fb - fa;
  return a.createdAt.getTime() - b.createdAt.getTime();
}

function whyKeep(keep: DupCard, others: DupCard[]): string {
  if (keep.telegramId && others.every(o => !o.telegramId)) return "есть Telegram — по нему бот узнаёт человека";
  const ta = keep.lastActivity?.getTime() ?? 0;
  if (ta > 0 && others.every(o => (o.lastActivity?.getTime() ?? 0) < ta)) return "была активность позже всех";
  return "заполнена полнее";
}

/** Группы дублей из карточек. Чистая функция — проверяется тестами */
export function findDuplicateGroups(cards: DupCard[]): DupGroup[] {
  // Объединение по ключам: union-find по индексам
  const parent = cards.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const how = new Map<string, Set<"username" | "phone" | "name">>();
  // Разные Telegram ID — разные люди: такие карточки не склеиваем ни напрямую, ни через третью
  const tgOf = new Map<number, string | null>(cards.map((c, i) => [i, c.telegramId]));
  const rootTg = (r: number) => tgOf.get(r) ?? null;

  const join = (i: number, j: number, by: "username" | "phone" | "name") => {
    const a = find(i), b = find(j);
    if (a === b) { how.get(String(a))?.add(by); return; }
    const ta = rootTg(a), tb = rootTg(b);
    if (ta && tb && ta !== tb) return;
    parent[b] = a;
    tgOf.set(a, ta ?? tb);
    const set = new Set([...(how.get(String(a)) ?? []), ...(how.get(String(b)) ?? []), by]);
    how.set(String(a), set);
    how.delete(String(b));
  };

  // Сильные ключи — первыми: иначе карточка из таблицы могла бы уйти к тёзке по имени
  for (const [key, by] of [
    [(c: DupCard) => normUsername(c.username), "username"],
    [(c: DupCard) => c.phoneDigits, "phone"],
    [(c: DupCard) => normName(c.firstName, c.lastName), "name"],
  ] as const) {
    const first = new Map<string, number>();
    cards.forEach((c, i) => {
      const k = key(c);
      if (!k) return;
      // Одно имя без фамилии слишком частое («Ксения», «Александр») — по нему не склеиваем
      if (by === "name" && !c.lastName?.trim()) return;
      const seen = first.get(k);
      if (seen === undefined) first.set(k, i);
      else join(seen, i, by);
    });
  }

  const clusters = new Map<number, DupCard[]>();
  cards.forEach((c, i) => {
    const r = find(i);
    clusters.set(r, [...(clusters.get(r) ?? []), c]);
  });

  const groups: DupGroup[] = [];
  for (const [root, list] of clusters) {
    if (list.length < 2) continue;
    const sorted = [...list].sort(better);
    const matchedBy = [...(how.get(String(root)) ?? [])];
    groups.push({
      cards: sorted,
      keepId: sorted[0].id,
      keepWhy: whyKeep(sorted[0], sorted.slice(1)),
      sure: matchedBy.includes("username") || matchedBy.includes("phone"),
      matchedBy,
    });
  }
  // Уверенные — сверху, внутри — по имени
  return groups.sort((a, b) => Number(b.sure) - Number(a.sure) ||
    a.cards[0].firstName.localeCompare(b.cards[0].firstName, "ru"));
}

/** Карточки из базы со всем, что нужно для выбора */
export async function loadDupCards(): Promise<DupCard[]> {
  const users = await prisma.user.findMany({
    select: {
      id: true, firstName: true, lastName: true, telegramId: true, username: true, phone: true, phoneDigits: true,
      source: true, isStaff: true, isDuplicate: true, createdAt: true, paidUntil: true,
      bizField: true, bizDescription: true, about: true, mmGroup: true, legalType: true, legalName: true, inn: true,
      contractFile: true, invoiceFile: true, tariffId: true, joinedAt: true, notes: true,
      _count: { select: { registrations: true, payments: true } },
    },
  });

  // Последнее действие самого человека: его сообщение боту, запись, оплата
  const [msgs, regs, pays] = await Promise.all([
    prisma.$queryRaw<Array<{ userId: string; at: number | bigint | string | null }>>`
      SELECT d.userId AS userId, MAX(m.createdAt) AS at FROM DialogMessage m JOIN Dialog d ON d.id = m.dialogId
      WHERE m.fromBot = 0 AND m.fromAdmin = 0 GROUP BY d.userId`,
    prisma.eventRegistration.groupBy({ by: ["userId"], _max: { createdAt: true } }),
    prisma.payment.groupBy({ by: ["userId"], _max: { createdAt: true } }),
  ]);
  const last = new Map<string, number>();
  const bump = (id: string, t: number | null) => { if (t && t > (last.get(id) ?? 0)) last.set(id, t); };
  for (const m of msgs) bump(m.userId, m.at === null ? null : typeof m.at === "string" ? Date.parse(m.at) : Number(m.at));
  for (const r of regs) bump(r.userId, r._max.createdAt?.getTime() ?? null);
  for (const p of pays) bump(p.userId, p._max.createdAt?.getTime() ?? null);

  return users.map(u => {
    const rec = u as unknown as Record<string, unknown>;
    return {
      id: u.id, firstName: u.firstName, lastName: u.lastName, telegramId: u.telegramId, username: u.username,
      phone: u.phone, phoneDigits: u.phoneDigits, source: u.source, isStaff: u.isStaff, isDuplicate: u.isDuplicate,
      createdAt: u.createdAt, paidUntil: u.paidUntil,
      lastActivity: last.has(u.id) ? new Date(last.get(u.id)!) : null,
      filled: FILLED_FIELDS.filter(f => rec[f] !== null && rec[f] !== undefined && rec[f] !== "").length,
      registrations: u._count.registrations,
      payments: u._count.payments,
    };
  });
}

/**
 * Карточка, заведённая менеджером по @username, у которой ещё нет Telegram ID.
 * Так бот узнаёт человека из таблицы, даже если телефона в ней нет. Только при
 * единственном совпадении: две карточки с одним ником — пусть решает менеджер.
 */
export async function findUnboundCardByUsername(username: string | null | undefined) {
  const u = normUsername(username);
  if (!u) return null;
  // SQLite через Prisma не сравнивает без регистра — берём карточки без ID и сверяем сами
  const candidates = await prisma.user.findMany({
    where: { telegramId: null, username: { not: null } },
    select: { id: true, username: true },
  });
  const hits = candidates.filter(c => normUsername(c.username) === u);
  if (hits.length !== 1) return null;
  return prisma.user.findUnique({ where: { id: hits[0].id } });
}
