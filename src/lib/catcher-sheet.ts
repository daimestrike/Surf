import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { prisma } from "./prisma";
import { loadColumns, type Column } from "./pipeline";
import { CATCH_REASON_LABEL, type CatchReason } from "./lead-catch";

/**
 * Google Таблица заявок ловца.
 *
 * Супер-админ один раз входит в Google, панель сама создаёт таблицу в его Диске
 * и дальше дописывает туда каждую пойманную заявку. Доступ — только drive.file:
 * панель видит лишь файлы, которые создала сама, остальной Диск ей недоступен.
 *
 * Строки пишем как есть (RAW) — сообщение из чата, начинающееся с «=», не
 * станет формулой. Наши столбцы — A…K; правее сотрудники могут вести свои
 * пометки, их мы не трогаем. Строку, которую удалили руками, обратно не
 * добавляем: решили, что заявка лишняя, — значит лишняя.
 */

const SCOPES = "openid email https://www.googleapis.com/auth/drive.file";
const TAB = "Заявки";
export const SHEET_TITLE = "Квантум — заявки ловца";
export const HEADER = [
  "Дата", "Имя", "Telegram", "Телефон", "Чат", "Сообщение", "Почему заявка",
  "Ссылка на сообщение", "Этап воронки", "Ответственный", "ID заявки",
];
const LAST_COL = "K"; // ID заявки — по нему находим строку, даже если таблицу пересортировали
const LOCK_MS = 2 * 60_000;

export class SheetError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

// ── Настройки и секреты ──────────────────────────────────────────────────────

export function googleConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() ?? "";
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() ?? "";
  const base = (process.env.GOOGLE_REDIRECT_BASE || process.env.NEXTAUTH_URL || "").trim().replace(/\/$/, "");
  return { clientId, clientSecret, redirectUri: base ? `${base}/api/google/callback` : "", configured: !!(clientId && clientSecret && base) };
}

/** Ключ шифрования токена — из секрета сервера, отдельный для Google */
function key(): Buffer {
  const secret = process.env.JWT_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) throw new SheetError("На сервере не задан JWT_SECRET — токен Google негде зашифровать", 503);
  return Buffer.from(hkdfSync("sha256", secret, "wbsurf-google", "refresh-token:v1", 32));
}

export function seal(value: unknown): string {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return [iv, c.getAuthTag(), data].map(b => b.toString("base64url")).join(".");
}

export function unseal<T>(raw: string): T {
  try {
    const [iv, tag, data] = raw.split(".").map(p => Buffer.from(p, "base64url"));
    const d = createDecipheriv("aes-256-gcm", key(), iv);
    d.setAuthTag(tag);
    return JSON.parse(Buffer.concat([d.update(data), d.final()]).toString("utf8"));
  } catch {
    throw new SheetError("Не удалось прочитать токен Google — подключите аккаунт заново", 503);
  }
}

export function sameState(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// ── OAuth ────────────────────────────────────────────────────────────────────

export function authorizeUrl(state: string): string {
  const cfg = googleConfig();
  if (!cfg.configured) throw new SheetError("Google не настроен на сервере: нужны GOOGLE_CLIENT_ID и GOOGLE_CLIENT_SECRET", 503);
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.search = new URLSearchParams({
    client_id: cfg.clientId, redirect_uri: cfg.redirectUri, response_type: "code", scope: SCOPES,
    access_type: "offline", prompt: "consent", include_granted_scopes: "true", state,
  }).toString();
  return u.toString();
}

interface TokenResponse { access_token: string; expires_in: number; refresh_token?: string; id_token?: string; scope?: string }

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  const cfg = googleConfig();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, ...params }),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (data.error === "invalid_grant") throw new SheetError("Google отозвал доступ — подключите аккаунт заново", 401);
    throw new SheetError(`Google не выдал доступ: ${data.error_description || data.error || res.status}`, 502);
  }
  return data as TokenResponse;
}

/** Почта из id_token. Его вернул сам Google по TLS в ответ на наш запрос — подпись не проверяем */
function emailFromIdToken(idToken?: string): string {
  try {
    const payload = JSON.parse(Buffer.from(idToken!.split(".")[1], "base64url").toString("utf8"));
    return typeof payload.email === "string" ? payload.email : "";
  } catch { return ""; }
}

/** Обмен кода из callback: сохраняем refresh-токен и почту */
export async function connectGoogle(code: string): Promise<string> {
  const t = await tokenRequest({ code, grant_type: "authorization_code", redirect_uri: googleConfig().redirectUri });
  if (!t.refresh_token) throw new SheetError("Google не дал постоянный доступ — уберите доступ в аккаунте Google и подключите заново", 502);
  if (!t.scope?.includes("drive.file")) throw new SheetError("Нужно разрешить доступ к файлам, которые создаёт панель", 400);
  const email = emailFromIdToken(t.id_token);
  await prisma.botSettings.upsert({
    where: { id: "singleton" },
    update: { googleEmail: email, googleTokenCipher: seal({ refresh: t.refresh_token }), catcherSheetError: "" },
    create: { id: "singleton", googleEmail: email, googleTokenCipher: seal({ refresh: t.refresh_token }) },
  });
  cached = { token: t.access_token, until: Date.now() + (t.expires_in - 60) * 1000 };
  return email;
}

let cached: { token: string; until: number } | null = null;

async function accessToken(cipher: string): Promise<string> {
  if (cached && cached.until > Date.now()) return cached.token;
  const { refresh } = unseal<{ refresh: string }>(cipher);
  const t = await tokenRequest({ refresh_token: refresh, grant_type: "refresh_token" });
  cached = { token: t.access_token, until: Date.now() + (t.expires_in - 60) * 1000 };
  return t.access_token;
}

/** Отключить: отзываем токен у Google и забываем его. Таблица остаётся в Диске */
export async function disconnectGoogle(): Promise<void> {
  const s = await prisma.botSettings.findUnique({ where: { id: "singleton" }, select: { googleTokenCipher: true } });
  if (s?.googleTokenCipher) {
    try {
      const { refresh } = unseal<{ refresh: string }>(s.googleTokenCipher);
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refresh)}`, { method: "POST", signal: AbortSignal.timeout(10_000) });
    } catch { /* отзыв не удался — всё равно забываем токен у себя */ }
  }
  cached = null;
  await prisma.botSettings.update({
    where: { id: "singleton" },
    data: { googleEmail: "", googleTokenCipher: "", catcherSheetError: "" },
  });
}

// ── Google Sheets API ────────────────────────────────────────────────────────

type Api = (path: string, init?: { method?: string; body?: unknown }) => Promise<Record<string, unknown>>;

function api(token: string): Api {
  return async (path, init = {}) => {
    const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets${path}`, {
      method: init.method ?? "GET",
      headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 404) throw new SheetError("Таблица не найдена — возможно, её удалили. Создайте новую", 404);
    if (res.status === 401) { cached = null; throw new SheetError("Google не принял доступ — подключите аккаунт заново", 401); }
    if (res.status === 403) throw new SheetError("Нет доступа к таблице — она создана не панелью или доступ отозван. Создайте новую", 403);
    if (!res.ok) throw new SheetError(`Google Таблицы: ${(data as { error?: { message?: string } }).error?.message || res.status}`, 502);
    return data as Record<string, unknown>;
  };
}

const range = (r: string) => encodeURIComponent(`${TAB}!${r}`);

async function createSheet(call: Api): Promise<{ id: string; url: string }> {
  const made = await call("", {
    method: "POST",
    body: {
      properties: { title: SHEET_TITLE, locale: "ru_RU", timeZone: "Europe/Moscow" },
      sheets: [{ properties: { title: TAB, gridProperties: { frozenRowCount: 1 } } }],
    },
  }) as { spreadsheetId: string; spreadsheetUrl: string; sheets: Array<{ properties: { sheetId: number } }> };
  const sheetId = made.sheets[0].properties.sheetId;
  await call(`/${made.spreadsheetId}/values/${range(`A1:${LAST_COL}1`)}?valueInputOption=RAW`, { method: "PUT", body: { values: [HEADER] } });
  // Шапка жирным, ширина столбцов по смыслу, текст сообщения переносится
  const widths = [130, 160, 140, 130, 200, 380, 170, 220, 150, 150, 210];
  await call(`/${made.spreadsheetId}:batchUpdate`, {
    method: "POST",
    body: {
      requests: [
        { repeatCell: { range: { sheetId, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true }, backgroundColor: { red: 0.96, green: 0.94, blue: 0.9 } } }, fields: "userEnteredFormat(textFormat,backgroundColor)" } },
        ...widths.map((px, i) => ({ updateDimensionProperties: { range: { sheetId, dimension: "COLUMNS", startIndex: i, endIndex: i + 1 }, properties: { pixelSize: px }, fields: "pixelSize" } })),
        { repeatCell: { range: { sheetId, startRowIndex: 1, startColumnIndex: 5, endColumnIndex: 6 }, cell: { userEnteredFormat: { wrapStrategy: "WRAP" } }, fields: "userEnteredFormat.wrapStrategy" } },
      ],
    },
  });
  return { id: made.spreadsheetId, url: made.spreadsheetUrl };
}

// ── Строки ───────────────────────────────────────────────────────────────────

const when = (d: Date) => new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
}).format(d);

function stageName(status: string, cols: Column[]): string {
  const col = cols.find(c => c.side === "lead" && c.stages.includes(status));
  if (!col) return status;
  if (col.key === "payment") return status === "proof_sent" ? "Чек на проверке" : status === "awaiting_proof" ? "Ждём чек" : "Ждём оплату";
  return col.label;
}

export interface SheetLead {
  id: string; createdAt: Date; firstName: string; lastName: string | null; username: string | null; phone: string | null;
  chatTitle: string | null; chatMessage: string | null; chatLink: string | null; catchReason: string | null;
  status: string; sheetHash: string | null; assigneeId: string | null;
}

export function leadRow(l: SheetLead, cols: Column[], staff: Map<string, string> = new Map()): string[] {
  return [
    when(l.createdAt),
    [l.firstName, l.lastName].filter(Boolean).join(" "),
    l.username ? `@${l.username}` : "",
    l.phone ?? "",
    l.chatTitle ?? "",
    (l.chatMessage ?? "").slice(0, 2000),
    CATCH_REASON_LABEL[l.catchReason as CatchReason] ?? "",
    l.chatLink ?? "",
    stageName(l.status, cols),
    (l.assigneeId && staff.get(l.assigneeId)) || "",
    l.id,
  ];
}

const hashOf = (row: string[]) => createHash("sha1").update(JSON.stringify(row)).digest("base64url");

/** Отпечаток без затрагивания updatedAt заявки: иначе любая выгрузка «меняла» бы её */
async function markSynced(id: string, hash: string | null) {
  await prisma.$executeRaw`UPDATE "Lead" SET "sheetHash" = ${hash} WHERE "id" = ${id}`;
}

// ── Синхронизация ────────────────────────────────────────────────────────────

export interface SyncResult { skipped?: string; added: number; updated: number }

async function takeLock(): Promise<boolean> {
  const now = new Date();
  const r = await prisma.botSettings.updateMany({
    where: { id: "singleton", OR: [{ catcherSheetLockUntil: null }, { catcherSheetLockUntil: { lt: now } }] },
    data: { catcherSheetLockUntil: new Date(now.getTime() + LOCK_MS) },
  });
  return r.count === 1;
}

const releaseLock = () => prisma.botSettings.update({ where: { id: "singleton" }, data: { catcherSheetLockUntil: null } }).catch(() => null);

/**
 * Новые заявки — вниз таблицы, у выгруженных обновляем строку, если что-то
 * поменялось (этап, ответственный, телефон). Сначала читаем столбец ID: так
 * строка находится, даже если таблицу отсортировали по-своему.
 */
export async function syncCatcherSheet(opts: { createIfMissing?: boolean } = {}): Promise<SyncResult> {
  const s = await prisma.botSettings.findUnique({
    where: { id: "singleton" },
    select: { googleTokenCipher: true, catcherSheetId: true },
  });
  if (!s?.googleTokenCipher) return { skipped: "Google не подключён", added: 0, updated: 0 };
  if (!s.catcherSheetId && !opts.createIfMissing) return { skipped: "Таблица не создана", added: 0, updated: 0 };
  if (!(await takeLock())) return { skipped: "Синхронизация уже идёт", added: 0, updated: 0 };

  try {
    const call = api(await accessToken(s.googleTokenCipher));
    let sheetId = s.catcherSheetId;
    if (!sheetId) {
      const made = await createSheet(call);
      sheetId = made.id;
      // Новая таблица пустая — выгружаем всё заново
      await prisma.$executeRaw`UPDATE "Lead" SET "sheetHash" = NULL WHERE "chatTitle" IS NOT NULL`;
      await prisma.botSettings.update({ where: { id: "singleton" }, data: { catcherSheetId: made.id, catcherSheetUrl: made.url } });
    }

    const leads: SheetLead[] = await prisma.lead.findMany({
      where: { chatTitle: { not: null } },
      orderBy: { createdAt: "asc" },
      select: {
        id: true, createdAt: true, firstName: true, lastName: true, username: true, phone: true,
        chatTitle: true, chatMessage: true, chatLink: true, catchReason: true, status: true, sheetHash: true, assigneeId: true,
      },
    });
    const cols = await loadColumns();
    const staff = new Map((await prisma.admin.findMany({ select: { id: true, name: true } })).map(a => [a.id, a.name]));

    const idCol = await call(`/${sheetId}/values/${range(`${LAST_COL}2:${LAST_COL}`)}?majorDimension=COLUMNS`) as { values?: string[][] };
    const rowOf = new Map<string, number>();
    (idCol.values?.[0] ?? []).forEach((id, i) => { if (id) rowOf.set(id, i + 2); });

    const toAppend: Array<{ id: string; row: string[]; hash: string }> = [];
    const toUpdate: Array<{ id: string; row: string[]; hash: string; at: number }> = [];
    for (const l of leads) {
      const row = leadRow(l, cols, staff), hash = hashOf(row);
      const at = rowOf.get(l.id);
      if (at) { if (hash !== l.sheetHash) toUpdate.push({ id: l.id, row, hash, at }); }
      else if (!l.sheetHash) toAppend.push({ id: l.id, row, hash });
      // есть отпечаток, но строки нет — её удалили руками, не возвращаем
    }

    if (toUpdate.length) {
      await call(`/${sheetId}/values:batchUpdate`, {
        method: "POST",
        body: { valueInputOption: "RAW", data: toUpdate.map(u => ({ range: `${TAB}!A${u.at}:${LAST_COL}${u.at}`, values: [u.row] })) },
      });
      for (const u of toUpdate) await markSynced(u.id, u.hash);
    }
    if (toAppend.length) {
      await call(`/${sheetId}/values/${range(`A1:${LAST_COL}1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
        method: "POST", body: { values: toAppend.map(a => a.row) },
      });
      for (const a of toAppend) await markSynced(a.id, a.hash);
    }

    await prisma.botSettings.update({ where: { id: "singleton" }, data: { catcherSheetSyncedAt: new Date(), catcherSheetError: "" } });
    return { added: toAppend.length, updated: toUpdate.length };
  } catch (e) {
    const message = e instanceof SheetError ? e.message : `Не удалось обновить таблицу: ${(e as Error).message}`;
    await prisma.botSettings.update({ where: { id: "singleton" }, data: { catcherSheetError: message.slice(0, 300) } }).catch(() => null);
    throw e instanceof SheetError ? e : new SheetError(message, 502);
  } finally {
    await releaseLock();
  }
}

/** Новая таблица вместо старой (старую удалили или хотят начать с чистого листа) */
export async function recreateCatcherSheet(): Promise<SyncResult> {
  await prisma.botSettings.update({ where: { id: "singleton" }, data: { catcherSheetId: "", catcherSheetUrl: "" } });
  return syncCatcherSheet({ createIfMissing: true });
}

let pending: ReturnType<typeof setTimeout> | null = null;

/** После поимки заявки: через несколько секунд, пачкой, если ловится сразу несколько */
export function queueCatcherSheetSync(delayMs = 5_000) {
  if (pending) return;
  pending = setTimeout(() => {
    pending = null;
    syncCatcherSheet().catch(e => console.error(`[catcher-sheet] ${(e as Error).message}`));
  }, delayMs);
  pending.unref?.();
}

export async function sheetStatus() {
  const s = await prisma.botSettings.findUnique({
    where: { id: "singleton" },
    select: { googleEmail: true, googleTokenCipher: true, catcherSheetUrl: true, catcherSheetSyncedAt: true, catcherSheetError: true },
  });
  const cfg = googleConfig();
  const caught = await prisma.lead.count({ where: { chatTitle: { not: null } } });
  return {
    configured: cfg.configured,
    redirectUri: cfg.redirectUri,
    connected: !!s?.googleTokenCipher,
    email: s?.googleEmail ?? "",
    sheetUrl: s?.catcherSheetUrl ?? "",
    syncedAt: s?.catcherSheetSyncedAt ?? null,
    error: s?.catcherSheetError ?? "",
    caught,
  };
}
