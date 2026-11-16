import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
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

type LeadForCrm = Prisma.LeadGetPayload<{ include: { tariff: { select: { title: true } } } }>;

/** Комментарий сделки: что менеджер CRM должен знать о человеке, не открывая клубную панель */
export function leadToCrm(lead: LeadForCrm): CrmLeadInput {
  const name = [lead.firstName, lead.lastName].filter(Boolean).join(" ");
  const lines = [
    `Заявка из Telegram-бота: ${lead.username ? `@${lead.username}` : `id ${lead.telegramId}`}`,
    lead.role && `Роль: ${labelOf(ROLES, lead.role)}`,
    lead.city && `Город: ${labelOf(CITIES, lead.city)}`,
    lead.request && `Запрос: ${labelOf(REQUESTS, lead.request)}`,
    lead.tariff && `Тариф: ${lead.tariff.title}`,
    lead.source && `Источник: ${lead.source}`,
    (lead.legalName || lead.inn) && `Компания: ${[lead.legalName, lead.inn && `ИНН ${lead.inn}`].filter(Boolean).join(", ")}`,
    lead.notes.trim() && `Заметки: ${lead.notes.trim()}`,
  ].filter(Boolean);
  return { title: `Заявка: ${name}`, firstName: lead.firstName, lastName: lead.lastName, phone: lead.phone, comment: lines.join("\n") };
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
    const lead = await prisma.lead.findUnique({ where: { id: leadId }, include: { tariff: { select: { title: true } } } });
    if (!lead) throw new FinanceError("Заявка не найдена", 404);
    const created = await CRM[provider].createDeal(leadToCrm(lead));
    try {
      const link = await prisma.crmLink.create({ data: { leadId, provider, externalId: created.externalId, url: created.url, createdBy: actor } });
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
