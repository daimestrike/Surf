import { createHash, randomBytes, randomInt, timingSafeEqual } from "crypto";
import { SignJWT, jwtVerify } from "jose";
import { prisma } from "@/lib/prisma";
import { phoneDigits } from "@/lib/invite";
import { sendToTelegram } from "@/lib/tg-send";
import { ApiError } from "./http";

/**
 * Вход резидента в приложение.
 *
 * Номер телефона → одноразовый код → пара токенов. Карточка ищется так же, как
 * кнопка «Поделиться номером» в боте: по `User.phoneDigits`.
 *
 * Код приходит сообщением от клубного бота — у каждого, кто уже пользуется
 * ботом, есть Telegram ID, и отдельный SMS-провайдер для них не нужен. Тем, кто
 * в бот ни разу не заходил, код пока не доставить: они получают понятный ответ
 * со ссылкой на менеджера (SMS — следующий шаг, см. требования).
 *
 * Локально код никуда не отправляется, а возвращается в ответе: в .env может
 * лежать токен боевого бота, и тестовый вход не должен писать живым людям.
 */

const ACCESS_TTL = "15m";
const REFRESH_DAYS = 60;
const OTP_TTL_MS = 5 * 60_000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_MS = 60_000;
const OTP_PER_HOUR = 5;

/** Код показываем в ответе вместо отправки: локальная разработка или явный флаг */
export function devOtp(): boolean {
  return process.env.MOBILE_OTP_DEV === "1" || process.env.NODE_ENV !== "production";
}

function secret(): Uint8Array {
  const raw = process.env.MOBILE_JWT_SECRET;
  if (raw && raw.length >= 32) return new TextEncoder().encode(raw);
  // У админки есть запасной секрет на случай пустого .env — для публичного API
  // это означало бы токены, которые может подделать кто угодно
  if (process.env.NODE_ENV === "production") {
    throw new ApiError(503, "not_configured", "Приложение временно недоступно: сервер не настроен.");
  }
  return new TextEncoder().encode("wbsurf-mobile-dev-secret-not-for-production");
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Основная карточка по номеру: дубликаты ведут на ту, с которой их слили */
async function findResidentByPhone(digits: string) {
  const card = await prisma.user.findFirst({
    where: { phoneDigits: digits, isDuplicate: false },
    orderBy: [{ telegramId: { sort: "desc", nulls: "last" } }, { createdAt: "asc" }],
  });
  return card;
}

/*
 * Вход для проверяющих магазина приложений (Google Play, RuStore). Им нужен
 * рабочий аккаунт, а код из Telegram они получить не могут. Номер и постоянный
 * код задаются в .env (MOBILE_REVIEW_PHONE, MOBILE_REVIEW_CODE); пока их нет —
 * такого входа нет вовсе. Карточка заводится сама при первом запросе кода:
 * резидент с оплаченным членством и без Telegram, поэтому рассылки и
 * напоминания до неё не доходят, а в админке её видно по имени и пометке.
 */
function reviewCode(digits: string): string | null {
  const phone = phoneDigits(process.env.MOBILE_REVIEW_PHONE ?? "");
  const code = (process.env.MOBILE_REVIEW_CODE ?? "").trim();
  if (!phone || phone !== digits || !/^\d{6}$/.test(code)) return null;
  return code;
}

async function ensureReviewResident(digits: string) {
  const year = new Date(Date.now() + 365 * 86400_000);
  const card = await findResidentByPhone(digits);
  if (!card) {
    await prisma.user.create({
      data: {
        firstName: "Проверка", lastName: "магазина приложений",
        phone: `+${digits}`, phoneDigits: digits,
        status: "active", stage: "active", source: "manual",
        joinedAt: new Date(), paidUntil: year,
        notes: "Тестовый вход для проверяющих Google Play и RuStore. Код — в .env сервера (MOBILE_REVIEW_CODE). Не удалять, пока приложение в магазинах.",
      },
    });
  } else if (!card.paidUntil || card.paidUntil.getTime() < Date.now() + 30 * 86400_000) {
    // Проверка может прийти через полгода, с новой версией, — членство не должно истечь
    await prisma.user.update({ where: { id: card.id }, data: { paidUntil: year, status: "active" } });
  }
}

export async function requestOtp(rawPhone: string): Promise<{ sentTo: "telegram" | "dev"; devCode?: string; resendIn: number }> {
  const digits = phoneDigits(rawPhone);
  if (!digits) throw new ApiError(400, "bad_phone", "Проверьте номер телефона — в нём должно быть 10–11 цифр.");

  const review = reviewCode(digits);
  if (review) {
    await ensureReviewResident(digits);
    await prisma.otpCode.create({
      data: { phoneDigits: digits, codeHash: sha256(`${digits}:${review}`), expiresAt: new Date(Date.now() + OTP_TTL_MS) },
    });
    console.log("[mobile] вход по номеру для проверяющих магазина");
    return { sentTo: "telegram", resendIn: OTP_RESEND_MS / 1000 };
  }

  const user = await findResidentByPhone(digits);
  if (!user) {
    throw new ApiError(404, "not_found",
      "Этого номера нет в списке резидентов. Если вы в клубе — напишите менеджеру, он добавит номер.");
  }
  if (user.status === "blocked") {
    throw new ApiError(403, "blocked", "Доступ закрыт. Напишите менеджеру клуба.");
  }

  const now = Date.now();
  const recent = await prisma.otpCode.findMany({
    where: { phoneDigits: digits, createdAt: { gte: new Date(now - 3600_000) } },
    orderBy: { createdAt: "desc" },
  });
  if (recent[0] && now - recent[0].createdAt.getTime() < OTP_RESEND_MS) {
    const wait = Math.ceil((OTP_RESEND_MS - (now - recent[0].createdAt.getTime())) / 1000);
    throw new ApiError(429, "too_soon", `Новый код можно запросить через ${wait} с.`);
  }
  if (recent.length >= OTP_PER_HOUR) {
    throw new ApiError(429, "too_many", "Слишком много попыток. Попробуйте через час или напишите менеджеру.");
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await prisma.otpCode.create({
    data: { phoneDigits: digits, codeHash: sha256(`${digits}:${code}`), expiresAt: new Date(now + OTP_TTL_MS) },
  });

  if (devOtp()) {
    console.log(`[mobile] код входа для ${digits}: ${code}`);
    return { sentTo: "dev", devCode: code, resendIn: OTP_RESEND_MS / 1000 };
  }

  if (!user.telegramId) {
    throw new ApiError(422, "no_channel",
      "Код приходит в Telegram от бота клуба, а вы в нём ещё не появлялись. Напишите менеджеру — он пришлёт ссылку.");
  }
  const sent = await sendToTelegram(
    user.telegramId,
    `🔐 Код для входа в приложение клуба: <b>${code}</b>\n\nДействует 5 минут. Никому его не сообщайте — даже менеджеру.`,
  );
  if (!sent.ok) {
    console.error("[mobile] код не отправлен:", sent.error);
    throw new ApiError(502, "send_failed", "Не получилось отправить код. Попробуйте через минуту.");
  }
  return { sentTo: "telegram", resendIn: OTP_RESEND_MS / 1000 };
}

export interface DeviceInfo {
  deviceName?: string;
  appVersion?: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

async function issueTokens(userId: string, sessionId: string, refreshToken: string): Promise<TokenPair> {
  const accessToken = await new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setAudience("mobile")
    .setIssuedAt()
    .setExpirationTime(ACCESS_TTL)
    .sign(secret());
  return { accessToken, refreshToken, expiresIn: 15 * 60 };
}

export async function verifyOtp(rawPhone: string, code: string, device: DeviceInfo): Promise<TokenPair & { userId: string }> {
  const digits = phoneDigits(rawPhone);
  if (!digits || !/^\d{6}$/.test(code)) throw new ApiError(400, "bad_code", "Введите 6 цифр из сообщения.");

  const otp = await prisma.otpCode.findFirst({
    where: { phoneDigits: digits, usedAt: null },
    orderBy: { createdAt: "desc" },
  });
  if (!otp || otp.expiresAt < new Date()) throw new ApiError(400, "expired", "Код устарел. Запросите новый.");
  if (otp.attempts >= OTP_MAX_ATTEMPTS) throw new ApiError(429, "too_many", "Слишком много неверных попыток. Запросите новый код.");

  if (!sameHash(otp.codeHash, sha256(`${digits}:${code}`))) {
    await prisma.otpCode.update({ where: { id: otp.id }, data: { attempts: { increment: 1 } } });
    throw new ApiError(400, "wrong_code", "Неверный код.");
  }
  await prisma.otpCode.update({ where: { id: otp.id }, data: { usedAt: new Date() } });

  const user = await findResidentByPhone(digits);
  if (!user) throw new ApiError(404, "not_found", "Карточка резидента не найдена. Напишите менеджеру.");
  if (user.status === "blocked") throw new ApiError(403, "blocked", "Доступ закрыт. Напишите менеджеру клуба.");

  const refreshToken = randomBytes(32).toString("base64url");
  const session = await prisma.appSession.create({
    data: {
      userId: user.id,
      refreshHash: sha256(refreshToken),
      deviceName: (device.deviceName ?? "").slice(0, 120),
      appVersion: (device.appVersion ?? "").slice(0, 40),
      expiresAt: new Date(Date.now() + REFRESH_DAYS * 86400_000),
    },
  });
  return { ...(await issueTokens(user.id, session.id, refreshToken)), userId: user.id };
}

/** Новый refresh взамен старого: украденный токен перестаёт работать после первого же обновления */
export async function refreshTokens(refreshToken: string): Promise<TokenPair> {
  const session = await prisma.appSession.findUnique({ where: { refreshHash: sha256(refreshToken) } });
  if (!session || session.revokedAt || session.expiresAt < new Date()) {
    throw new ApiError(401, "session_expired", "Сессия завершена. Войдите заново.");
  }
  const next = randomBytes(32).toString("base64url");
  await prisma.appSession.update({
    where: { id: session.id },
    data: {
      refreshHash: sha256(next),
      lastSeenAt: new Date(),
      expiresAt: new Date(Date.now() + REFRESH_DAYS * 86400_000),
    },
  });
  return issueTokens(session.userId, session.id, next);
}

export async function revokeSession(refreshToken: string): Promise<void> {
  await prisma.appSession.updateMany({
    where: { refreshHash: sha256(refreshToken), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/** Резидент из заголовка Authorization. Заблокированный — 403, как в боте */
export async function requireResident(req: Request) {
  return (await requireResidentSession(req)).user;
}

/** Резидент и его вход (сеанс) — для того, что привязано к телефону, например push-токена */
export async function requireResidentSession(req: Request) {
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) throw new ApiError(401, "unauthorized", "Нужно войти в приложение.");

  let userId: string, sessionId: string;
  try {
    const { payload } = await jwtVerify(token, secret(), { audience: "mobile" });
    userId = String(payload.sub ?? "");
    sessionId = String(payload.sid ?? "");
  } catch {
    throw new ApiError(401, "token_expired", "Сессия устарела.");
  }

  const [user, session] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId } }),
    prisma.appSession.findUnique({ where: { id: sessionId } }),
  ]);
  if (!user || !session || session.revokedAt) throw new ApiError(401, "session_expired", "Сессия завершена. Войдите заново.");
  if (user.status === "blocked") throw new ApiError(403, "blocked", "Доступ закрыт. Напишите менеджеру клуба.");

  // Отметка активности не чаще раза в 5 минут — без записи на каждый запрос
  if (Date.now() - session.lastSeenAt.getTime() > 5 * 60_000) {
    prisma.appSession.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } }).catch(() => {});
  }
  return { user, sessionId: session.id };
}

export type Resident = Awaited<ReturnType<typeof requireResident>>;

/**
 * Для разделов, открытых гостям: без токена — null. Токен есть, но устарел —
 * всё равно 401, чтобы приложение обновило его, а не показало гостевую версию.
 */
export async function optionalResident(req: Request): Promise<Resident | null> {
  if (!(req.headers.get("authorization") ?? "").startsWith("Bearer ")) return null;
  return requireResident(req);
}
