import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { stageLabel } from "../pipeline";
import { FinanceError } from "../finance/domain";
import { CITIES, REQUESTS, ROLES, labelOf } from "../presale-shared";
import { amocrm } from "./amocrm";
import { bitrix24 } from "./bitrix24";
import { CRM_PROVIDERS, type CrmConnector, type CrmLeadInput, type CrmProvider, type CrmSummary } from "./types";

export const CRM: Record<CrmProvider, CrmConnector> = { amocrm, bitrix24 };

export function safeCrmError(e: unknown): string {
  return e instanceof FinanceError ? e.message : "Ошибка обращения к CRM. Проверьте настройки интеграции.";
}

function configuration(provider: CrmProvider) {
  try { CRM[provider].config(); return { configured: true, configurationError: null }; }
  catch (e) { return { configured: false, configurationError: safeCrmError(e) }; }
}

/** Состояние CRM для экрана интеграций — без токенов и адресов вебхуков */
export async function crmStatus() {
  const rows = await prisma.crmConnection.findMany();
  return CRM_PROVIDERS.map(id => {
    const row = rows.find(r => r.id === id);
    let summary: CrmSummary | null = null;
    try { summary = row?.summary ? JSON.parse(row.summary) as CrmSummary : null; } catch { summary = null; }
    return { id, title: CRM[id].title, ...configuration(id), summary, summaryAt: row?.summaryAt ?? null,
      lastError: row?.lastError ?? null, lastErrorAt: row?.lastErrorAt ?? null };
  });
}

/** Список подключенных CRM — для кнопок в карточке заявки */
export function configuredCrms() {
  return CRM_PROVIDERS.filter(id => configuration(id).configured).map(id => ({ id, title: CRM[id].title }));
}

export async function refreshCrmSummary(provider: CrmProvider): Promise<CrmSummary> {
  const config = configuration(provider);
  if (!config.configured) throw new FinanceError(config.configurationError || "CRM не настроена", 503);
  try {
    const summary = await CRM[provider].summary();
    const data = { summary: JSON.stringify(summary), summaryAt: new Date(), lastError: null, lastErrorAt: null };
    await prisma.crmConnection.upsert({ where: { id: provider }, create: { id: provider, ...data }, update: data });
    return summary;
  } catch (e) {
    const data = { lastError: safeCrmError(e), lastErrorAt: new Date() };
    await prisma.crmConnection.upsert({ where: { id: provider }, create: { id: provider, ...data }, update: data });
    throw e;
  }
}

export const LEAD_CRM_INCLUDE = {
  tariff: { select: { title: true, price: true } },
  assignee: { select: { firstName: true, lastName: true } },
} satisfies Prisma.LeadInclude;
type LeadForCrm = Prisma.LeadGetPayload<{ include: typeof LEAD_CRM_INCLUDE }>;
export interface LeadCrmContext {
  /** Каким ботом пришла заявка — название из панели */
  botName?: string;
  /** Адрес панели: ссылка на карточку заявки в анкете */
  panelUrl?: string | null;
}

/** Название бота хранится для Telegram с HTML-сущностями: «&quot;КВАНТУМ&quot;» → «"КВАНТУМ"» */
const plain = (s: string) => s.replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const fmtMsk = (d: Date) => d.toLocaleString("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const nameOf = (u: { firstName: string; lastName: string | null }) => [u.firstName, u.lastName].filter(Boolean).join(" ");
/** Откуда заявка — тегом сделки: по нему в amoCRM видно бот, ловца и приложение */
const originTag = (lead: { botId: string; chatTitle: string | null }) => (lead.botId === "app" ? "приложение" : lead.chatTitle ? "ловец" : "бот");

/** Анкета для CRM: всё, что менеджер должен знать о человеке, не открывая клубную панель */
export function leadToCrm(lead: LeadForCrm, ctx: LeadCrmContext = {}): CrmLeadInput {
  const name = [lead.firstName, lead.lastName].filter(Boolean).join(" ");
  const panel = ctx.panelUrl && /^https:\/\//.test(ctx.panelUrl) ? `${ctx.panelUrl.replace(/\/+$/, "")}/pipeline?card=lead:${lead.id}` : "";
  const lines = [
    `Заявка из ${lead.botId === "app" ? "приложения клуба" : `Telegram${ctx.botName ? ` («${plain(ctx.botName)}»)` : ""}`}: ${lead.username ? `@${lead.username}` : `id ${lead.telegramId}`}`,
    lead.username && `Telegram: https://t.me/${lead.username}`,
    lead.phone && `Телефон: ${lead.phone}`,
    lead.role && `Роль: ${labelOf(ROLES, lead.role)}`,
    lead.city && `Город: ${labelOf(CITIES, lead.city)}`,
    lead.request && `Запрос: ${labelOf(REQUESTS, lead.request)}`,
    lead.tariff && `Тариф: ${lead.tariff.title}${lead.tariff.price ? ` — ${lead.tariff.price.toLocaleString("ru-RU")} ₽` : ""}`,
    lead.source && `Источник: ${lead.source}`,
    lead.chatTitle && `Пойман в чате «${lead.chatTitle}»${lead.catchReason ? ` (${lead.catchReason})` : ""}`,
    lead.chatMessage && `Сообщение: ${lead.chatMessage.trim().slice(0, 600)}`,
    lead.chatLink && `Ссылка на сообщение: ${lead.chatLink}`,
    `Этап в панели: ${stageLabel(lead.status)}`,
    lead.step && `Дошёл в боте до шага: ${lead.step}`,
    lead.invitedAt && `Нажал «Получить приглашение»: ${fmtMsk(lead.invitedAt)}`,
    lead.assignee && `Ведёт в панели: ${nameOf(lead.assignee)}`,
    lead.meetingAt && `Встреча с основателями: ${fmtMsk(lead.meetingAt)}${lead.meetingNote.trim() ? ` — ${lead.meetingNote.trim()}` : ""}`,
    (lead.legalName || lead.inn) && `Компания: ${[lead.legalName, lead.inn && `ИНН ${lead.inn}`].filter(Boolean).join(", ")}`,
    lead.notes.trim() && `Заметки: ${lead.notes.trim()}`,
    `Заявка создана: ${fmtMsk(lead.createdAt)}`,
    panel && `Карточка в панели: ${panel}`,
  ].filter(Boolean);
  return {
    title: `Заявка: ${name}`, firstName: lead.firstName, lastName: lead.lastName, phone: lead.phone, comment: lines.join("\n"),
    telegram: lead.username?.replace(/^@/, "") || null,
    position: lead.role ? labelOf(ROLES, lead.role) : null,
    price: lead.tariff?.price || null,
    tags: ["surf", originTag(lead)],
  };
}

/** Отпечаток анкеты: изменился — сделку в CRM пора обновить */
export const crmHash = (input: CrmLeadInput) => createHash("sha1").update(JSON.stringify(input)).digest("hex");

async function crmContext(lead: { botId: string }): Promise<LeadCrmContext> {
  const bot = await prisma.bot.findUnique({ where: { id: lead.botId }, select: { displayName: true } }).catch(() => null);
  return { botName: bot?.displayName || undefined, panelUrl: process.env.NEXTAUTH_URL ?? null };
}

// Двойной клик в одном процессе не должен создать две сделки
const inFlight = new Set<string>();

/** Передает заявку в CRM. Повторная передача возвращает уже созданную сделку. */
export async function exportLeadToCrm(leadId: string, provider: CrmProvider, actor: string) {
  const existing = await prisma.crmLink.findUnique({ where: { leadId_provider: { leadId, provider } } });
  if (existing) return { link: existing, created: false };
  const config = configuration(provider);
  if (!config.configured) throw new FinanceError(config.configurationError || "CRM не настроена", 503);
  const key = `${leadId}:${provider}`;
  if (inFlight.has(key)) throw new FinanceError("Заявка уже передается в CRM. Подождите несколько секунд.", 409);
  inFlight.add(key);
  try {
    const lead = await prisma.lead.findUnique({ where: { id: leadId }, include: LEAD_CRM_INCLUDE });
    if (!lead) throw new FinanceError("Заявка не найдена", 404);
    const input = leadToCrm(lead, await crmContext(lead));
    const created = await CRM[provider].createDeal(input);
    try {
      const link = await prisma.crmLink.create({ data: { leadId, provider, externalId: created.externalId, url: created.url, createdBy: actor,
        contactId: created.contactId ?? null, noteId: created.noteId ?? null, syncHash: crmHash(input), syncedAt: new Date() } });
      return { link, created: true };
    } catch (e) {
      // Другой процесс успел раньше — показываем его сделку
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        return { link: await prisma.crmLink.findUniqueOrThrow({ where: { leadId_provider: { leadId, provider } } }), created: false };
      }
      throw e;
    }
  } finally { inFlight.delete(key); }
}

// ─── Автоматическая передача в amoCRM ───────────────────────────────────────

/** Кто передал сделку, если не человек кнопкой */
export const AUTO_ACTOR = "автоматически";
/** Новая заявка ждёт пару минут: за это время человек отвечает на первые вопросы бота */
const SETTLE_MS = 2 * 60_000;
/** После ошибки по заявке не стучимся в CRM каждую минуту */
const RETRY_MS = 15 * 60_000;
/** Обновляем анкеты заявок, которые менялись за последние 60 дней */
const UPDATE_WINDOW_MS = 60 * 86_400_000;
const BATCH = 20;
const failedAt = new Map<string, number>();
let syncing = false;

export const autoExportEnabled = () => configuration("amocrm").configured && process.env.AMOCRM_AUTO_EXPORT !== "0";

async function noteError(provider: CrmProvider, e: unknown) {
  const data = { lastError: `Передача заявок: ${safeCrmError(e)}`, lastErrorAt: new Date() };
  await prisma.crmConnection.upsert({ where: { id: provider }, create: { id: provider, ...data }, update: data }).catch(() => null);
}

/**
 * Раз в минуту из процесса ботов. Заявки этапа «Новые» без сделки — создаём
 * сделку в amoCRM. Уже переданные — если анкета изменилась (пришёл телефон,
 * роль, сменился этап), переписываем примечание с анкетой и свой контакт.
 * Выключается AMOCRM_AUTO_EXPORT=0
 */
export async function syncLeadsToCrm(now = new Date()): Promise<{ created: number; updated: number; failed: number }> {
  const result = { created: 0, updated: 0, failed: 0 };
  if (syncing || !autoExportEnabled()) return result;
  syncing = true;
  const provider: CrmProvider = "amocrm";
  try {
    const fresh = await prisma.lead.findMany({
      where: { status: "new", createdAt: { lte: new Date(now.getTime() - SETTLE_MS) }, crmLinks: { none: { provider } } },
      orderBy: { createdAt: "asc" }, take: BATCH * 2, select: { id: true },
    });
    for (const { id } of fresh.filter(l => now.getTime() - (failedAt.get(l.id) ?? 0) > RETRY_MS).slice(0, BATCH)) {
      try {
        if ((await exportLeadToCrm(id, provider, AUTO_ACTOR)).created) result.created++;
        failedAt.delete(id);
      } catch (e) {
        result.failed++;
        failedAt.set(id, now.getTime());
        await noteError(provider, e);
        // Токен отозван или аккаунт не оплачен — остальным заявкам будет то же самое
        if (e instanceof FinanceError && e.status === 503) break;
      }
    }

    const update = CRM[provider].updateDeal;
    if (!update) return result;
    const links = await prisma.crmLink.findMany({
      where: { provider, lead: { updatedAt: { gte: new Date(now.getTime() - UPDATE_WINDOW_MS) } } },
      include: { lead: { include: LEAD_CRM_INCLUDE } },
    });
    const bots = new Map((await prisma.bot.findMany({ select: { id: true, displayName: true } })).map(b => [b.id, b.displayName]));
    let done = 0;
    for (const link of links) {
      if (done >= BATCH) break;
      if (link.syncError && link.syncedAt && now.getTime() - link.syncedAt.getTime() < RETRY_MS) continue;
      const input = leadToCrm(link.lead, { botName: bots.get(link.lead.botId) || undefined, panelUrl: process.env.NEXTAUTH_URL ?? null });
      const hash = crmHash(input);
      if (hash === link.syncHash && !link.syncError) continue;
      done++;
      try {
        const ids = await update({ externalId: link.externalId, contactId: link.contactId, noteId: link.noteId }, input);
        await prisma.crmLink.update({ where: { id: link.id }, data: { ...ids, syncHash: hash, syncedAt: now, syncError: null } });
        result.updated++;
      } catch (e) {
        result.failed++;
        await prisma.crmLink.update({ where: { id: link.id }, data: { syncedAt: now, syncError: safeCrmError(e) } });
        await noteError(provider, e);
        if (e instanceof FinanceError && e.status === 503) break;
      }
    }
    return result;
  } finally { syncing = false; }
}
