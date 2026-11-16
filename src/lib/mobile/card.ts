import { randomBytes } from "crypto";
import { unlink, writeFile } from "fs/promises";
import { prisma } from "@/lib/prisma";
import { membershipLabel, membershipState } from "@/lib/membership";
import { ALLOWED_IMAGE_TYPES, MAX_IMAGE_BYTES, uploadPath } from "@/lib/uploads";
import { ApiError } from "./http";
import type { Resident } from "./auth";

/**
 * Визитка резидента и знакомства в приложении.
 *
 * Визитка — то, что человек рассказывает о себе. Сфера, бизнес, «о себе» и
 * «кого ищу» пишутся в те же поля, что читает подбор Квантум Кофе: заполнил
 * визитку — и пару ему подбирают точнее.
 *
 * Знакомство появляется, когда один показал свой QR, а другой его
 * отсканировал (показать код — уже согласие), или когда клуб свёл их в
 * Квантум Кофе. Хранится в обе стороны.
 */

/** Оформление визитки — от статуса в клубе. Сервер решает, приложение рисует */
export type CardTier = "staff" | "veteran" | "resident" | "member";

const CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
function newCode(): string {
  const bytes = randomBytes(10);
  return Array.from(bytes, b => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

const S = (v: string | null | undefined) => (v ?? "").trim();

/** Визитка есть у каждого — заводится при первом обращении */
export async function ensureCard(userId: string) {
  const existing = await prisma.memberCard.findUnique({ where: { userId } });
  if (existing) return existing;
  for (let i = 0; i < 3; i++) {
    try {
      return await prisma.memberCard.create({ data: { userId, code: newCode() } });
    } catch (e) {
      // Гонка двух запросов или редкое совпадение кода — читаем ещё раз
      const again = await prisma.memberCard.findUnique({ where: { userId } });
      if (again) return again;
      if (i === 2) throw e;
    }
  }
  throw new ApiError(500, "internal", "Не удалось создать визитку.");
}

/** Адрес визитки для QR и «Поделиться». Без настройки — адрес, с которого пришёл запрос */
export function publicBase(req: Request): string {
  const env = process.env.MOBILE_PUBLIC_URL || process.env.PUBLIC_URL;
  if (env) return env.replace(/\/+$/, "");
  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? url.host;
  const proto = req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto}://${host}`;
}

export const avatarUrl = (file: string | null | undefined) => (file ? `/api/mobile/v1/files/avatars/${file}` : null);

type CardUser = {
  id: string; firstName: string; lastName: string | null; username: string | null; phone: string | null;
  isStaff: boolean; paidUntil: Date | null; createdAt: Date; tariffId: string | null;
  bizField: string | null; bizDescription: string | null; about: string | null;
};

const userSelect = {
  id: true, firstName: true, lastName: true, username: true, phone: true, isStaff: true, paidUntil: true,
  createdAt: true, tariffId: true, bizField: true, bizDescription: true, about: true, status: true, isDuplicate: true,
} as const;

/** С какого года в клубе: первая оплата членства, иначе — когда завели карточку */
async function memberSince(u: CardUser): Promise<number> {
  const first = await prisma.membershipLog.findFirst({ where: { userId: u.id }, orderBy: { createdAt: "asc" }, select: { createdAt: true } });
  return (first?.createdAt ?? u.createdAt).getFullYear();
}

function tierOf(u: CardUser, since: number): { tier: CardTier; label: string } {
  if (u.isStaff) return { tier: "staff", label: "Команда клуба" };
  const state = membershipState(u.paidUntil);
  const active = state === "active" || state === "expiring";
  if (!active) return { tier: "member", label: "Участник клуба" };
  // Год и больше в клубе — особая визитка
  return new Date().getFullYear() - since >= 1
    ? { tier: "veteran", label: `Резидент с ${since}` }
    : { tier: "resident", label: "Резидент клуба" };
}

/**
 * Визитка для показа. viewer — кто смотрит: себе видно всё, знакомым —
 * телефон (если разрешён) и Telegram, остальным — только визитка.
 */
async function cardView(u: CardUser, viewer: Resident | null, base: string) {
  const [card, networking, tariff, since] = await Promise.all([
    ensureCard(u.id),
    prisma.networkingProfile.findUnique({ where: { userId: u.id }, select: { interest: true, wantsMatch: true } }),
    u.tariffId ? prisma.tariff.findUnique({ where: { id: u.tariffId }, select: { title: true } }) : null,
    memberSince(u),
  ]);
  const isMe = viewer?.id === u.id;
  const contact = viewer && !isMe
    ? await prisma.memberContact.findUnique({ where: { ownerId_contactId: { ownerId: viewer.id, contactId: u.id } } })
    : null;
  const { tier, label } = tierOf(u, since);
  const close = isMe || !!contact;

  return {
    userId: u.id,
    code: card.code,
    shareUrl: `${base}/c/${card.code}`,
    firstName: u.firstName,
    lastName: u.lastName,
    avatarUrl: avatarUrl(card.avatar),
    company: card.company,
    position: card.position,
    city: card.city,
    bizField: S(u.bizField),
    bizDescription: S(u.bizDescription),
    about: S(u.about),
    lookingFor: S(networking?.interest),
    canHelp: card.canHelp,
    website: card.website,
    tier,
    tierLabel: label,
    tariff: tariff?.title ?? null,
    memberSince: since,
    statusLabel: u.isStaff ? "Сотрудник клуба" : membershipLabel(u.paidUntil),
    openToMeet: !!networking?.wantsMatch,
    phone: isMe || (contact && card.showPhone) ? u.phone : null,
    telegram: close && u.username ? u.username : null,
    showPhone: isMe ? card.showPhone : undefined,
    isMe,
    isContact: !!contact,
    contactSource: contact?.source ?? null,
  };
}

export type CardView = Awaited<ReturnType<typeof cardView>>;

/** Визитки нескольких людей в заданном порядке — для групп и поиска */
export async function cardsOf(ids: string[], viewer: Resident, req: Request): Promise<CardView[]> {
  if (!ids.length) return [];
  const users = await prisma.user.findMany({
    where: { id: { in: ids }, isDuplicate: false, status: { not: "blocked" } },
    select: userSelect,
  });
  const byId = new Map(users.map(u => [u.id, u]));
  const base = publicBase(req);
  return Promise.all(ids.flatMap(id => (byId.has(id) ? [cardView(byId.get(id)!, viewer, base)] : [])));
}

export async function myCard(u: Resident, req: Request) {
  return cardView(u, u, publicBase(req));
}

const LIMITS = { company: 120, position: 120, city: 80, bizField: 120, bizDescription: 1000, about: 1000, lookingFor: 500, canHelp: 500, website: 200 } as const;

export async function updateMyCard(u: Resident, body: Record<string, unknown>, req: Request) {
  const text = (k: keyof typeof LIMITS) => (typeof body[k] === "string" ? (body[k] as string).trim().slice(0, LIMITS[k]) : undefined);
  const website = text("website");
  if (website && !/^https?:\/\/\S+\.\S+$/i.test(website) && !/^[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(website)) {
    throw new ApiError(400, "bad_website", "Сайт — в виде example.ru или https://example.ru");
  }
  await ensureCard(u.id);
  await prisma.memberCard.update({
    where: { userId: u.id },
    data: {
      company: text("company"), position: text("position"), city: text("city"), canHelp: text("canHelp"),
      website: website === undefined ? undefined : website && !/^https?:\/\//i.test(website) ? `https://${website}` : website,
      showPhone: typeof body.showPhone === "boolean" ? body.showPhone : undefined,
    },
  });
  const bizField = text("bizField"), bizDescription = text("bizDescription"), about = text("about");
  if (bizField !== undefined || bizDescription !== undefined || about !== undefined) {
    // Пустая строка — стереть, как в карточке панели
    await prisma.user.update({
      where: { id: u.id },
      data: {
        bizField: bizField === undefined ? undefined : bizField || null,
        bizDescription: bizDescription === undefined ? undefined : bizDescription || null,
        about: about === undefined ? undefined : about || null,
      },
    });
  }
  const lookingFor = text("lookingFor");
  if (lookingFor !== undefined) {
    // «Кого ищу» — то же поле, что вопрос Квантум Кофе. Участие в подборе не меняем
    await prisma.networkingProfile.upsert({
      where: { userId: u.id },
      update: { interest: lookingFor || null },
      create: { userId: u.id, wantsMatch: false, interest: lookingFor || null },
    });
  }
  const fresh = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
  return cardView(fresh, fresh, publicBase(req));
}

export async function setAvatar(u: Resident, file: File | null, req: Request) {
  const card = await ensureCard(u.id);
  let fileName: string | null = null;
  if (file) {
    const ext = ALLOWED_IMAGE_TYPES[file.type];
    if (!ext) throw new ApiError(415, "bad_file", "Фото — в JPG, PNG или WebP.");
    if (file.size > MAX_IMAGE_BYTES) throw new ApiError(413, "too_big", "Фото больше 8 МБ.");
    fileName = `av-${Date.now()}-${randomBytes(6).toString("hex")}.${ext.replace(/^\./, "")}`;
    const full = uploadPath(fileName, "avatars");
    if (!full) throw new ApiError(500, "internal", "Не удалось сохранить фото.");
    await writeFile(full, Buffer.from(await file.arrayBuffer()));
  }
  await prisma.memberCard.update({ where: { id: card.id }, data: { avatar: fileName } });
  if (card.avatar) {
    const old = uploadPath(card.avatar, "avatars");
    if (old) await unlink(old).catch(() => {});
  }
  return myCard(u, req);
}

/** Чужая визитка по коду из QR или ссылки */
export async function cardByCode(viewer: Resident | null, code: string, req: Request) {
  const card = await prisma.memberCard.findUnique({ where: { code: code.trim().toLowerCase() } });
  const u = card ? await prisma.user.findUnique({ where: { id: card.userId }, select: userSelect }) : null;
  if (!u || u.status === "blocked" || u.isDuplicate) throw new ApiError(404, "not_found", "Визитка не найдена.");
  return cardView(u, viewer, publicBase(req));
}

/** Знакомство в обе стороны. Повторное добавление ничего не ломает */
async function connect(a: string, b: string, source: string) {
  if (a === b) return;
  for (const [ownerId, contactId] of [[a, b], [b, a]]) {
    await prisma.memberContact.upsert({
      where: { ownerId_contactId: { ownerId, contactId } },
      update: {},
      create: { ownerId, contactId, source },
    });
  }
}

export async function addContact(u: Resident, code: string, req: Request) {
  const card = await prisma.memberCard.findUnique({ where: { code: code.trim().toLowerCase() } });
  if (!card) throw new ApiError(404, "not_found", "Визитка не найдена. Попросите показать QR ещё раз.");
  if (card.userId === u.id) throw new ApiError(400, "self", "Это ваша визитка 🙂");
  const other = await prisma.user.findUnique({ where: { id: card.userId }, select: userSelect });
  if (!other || other.status === "blocked" || other.isDuplicate) throw new ApiError(404, "not_found", "Визитка не найдена.");
  await connect(u.id, other.id, "qr");
  return cardView(other, u, publicBase(req));
}

/** Пара Квантум Кофе — тоже знакомство: подтягиваем при каждом открытии списка */
export async function syncCoffeeContacts(u: Resident) {
  const p = await prisma.networkingProfile.findUnique({ where: { userId: u.id }, select: { matchedWith: true } });
  const met = await prisma.coffeeMatch.findMany({
    where: { status: "introduced", OR: [{ aUserId: u.id }, { bUserId: u.id }] },
    select: { aUserId: true, bUserId: true },
  }).catch(() => [] as Array<{ aUserId: string; bUserId: string }>);
  const ids = new Set(met.map(m => (m.aUserId === u.id ? m.bUserId : m.aUserId)));
  if (p?.matchedWith) ids.add(p.matchedWith);
  for (const id of ids) await connect(u.id, id, "coffee");
}

export async function listContacts(u: Resident, req: Request) {
  await syncCoffeeContacts(u);
  const rows = await prisma.memberContact.findMany({ where: { ownerId: u.id }, orderBy: { createdAt: "desc" } });
  const users = await prisma.user.findMany({ where: { id: { in: rows.map(r => r.contactId) }, isDuplicate: false, status: { not: "blocked" } }, select: userSelect });
  const byId = new Map(users.map(x => [x.id, x]));
  const base = publicBase(req);
  const cards = [];
  for (const r of rows) {
    const other = byId.get(r.contactId);
    if (other) cards.push(await cardView(other, u, base));
  }
  return cards;
}

export async function removeContact(u: Resident, contactId: string) {
  await prisma.memberContact.deleteMany({ where: { ownerId: u.id, contactId } });
  return { ok: true };
}

/** Визитка для веб-страницы по ссылке из QR: без телефона и Telegram */
export async function publicCard(code: string) {
  const card = await prisma.memberCard.findUnique({ where: { code: code.trim().toLowerCase() } });
  const u = card ? await prisma.user.findUnique({ where: { id: card.userId }, select: userSelect }) : null;
  if (!card || !u || u.status === "blocked" || u.isDuplicate) return null;
  const since = await memberSince(u);
  const { tier, label } = tierOf(u, since);
  const networking = await prisma.networkingProfile.findUnique({ where: { userId: u.id }, select: { interest: true } });
  return {
    code: card.code, firstName: u.firstName, lastName: u.lastName, avatarUrl: avatarUrl(card.avatar),
    company: card.company, position: card.position, city: card.city,
    bizField: S(u.bizField), about: S(u.about), canHelp: card.canHelp, lookingFor: S(networking?.interest),
    website: card.website, tier, tierLabel: label,
  };
}
