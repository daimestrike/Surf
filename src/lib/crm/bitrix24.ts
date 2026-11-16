import { z } from "zod";
import { FinanceError } from "../finance/domain";
import { remoteRequest, parseRemoteJson, RemoteError } from "../finance/http";
import { bitrixConfig } from "./config";
import { buildPipeline, crmAmountMinor, type CrmConnector, type CrmLeadInput, type CrmSummary } from "./types";

const MAX_PAGES = 100;
const reply = z.object({ result: z.unknown(), next: z.number().optional(), total: z.number().optional() });

/** REST Битрикс24 через входящий вебхук: POST JSON на <вебхук>/<метод>.json */
async function call(method: string, params: Record<string, unknown> = {}) {
  const cfg = bitrixConfig();
  try {
    const raw = await remoteRequest(new URL(`${method}.json`, cfg.webhook), { method: "POST", body: JSON.stringify(params),
      headers: { Accept: "application/json", "Content-Type": "application/json" } });
    const parsed = reply.safeParse(parseRemoteJson(raw));
    if (!parsed.success) throw new FinanceError("Битрикс24 вернул некорректный ответ", 502);
    return parsed.data;
  } catch (e) {
    if (e instanceof RemoteError && e.remoteStatus === 401) throw new FinanceError("Битрикс24 отклонил вебхук: проверьте BITRIX24_WEBHOOK_URL", 503);
    if (e instanceof RemoteError && e.remoteStatus === 403) throw new FinanceError(`У вебхука Битрикс24 нет прав на ${method}`, 503);
    throw e;
  }
}

const deal = z.object({ STAGE_ID: z.string(), CATEGORY_ID: z.union([z.string(), z.number()]).nullish(),
  OPPORTUNITY: z.union([z.string(), z.number()]).nullish(), CURRENCY_ID: z.string().nullish() });
const status = z.object({ ENTITY_ID: z.string(), STATUS_ID: z.string(), NAME: z.string(), SORT: z.union([z.string(), z.number()]).nullish(),
  SEMANTICS: z.string().nullish() });

async function summary(): Promise<CrmSummary> {
  // Воронки сделок. На старых порталах метода нет — тогда одна общая воронка.
  let categories: Array<{ id: string; name: string }> = [{ id: "0", name: "Общая" }];
  try {
    const parsed = z.object({ categories: z.array(z.object({ id: z.union([z.number(), z.string()]), name: z.string() })) }).safeParse((await call("crm.category.list", { entityTypeId: 2 })).result);
    if (parsed.success && parsed.data.categories.length) categories = parsed.data.categories.map(c => ({ id: String(c.id), name: c.name }));
  } catch (e) {
    const missingMethod = e instanceof RemoteError && e.remoteStatus === 400, noAccess = e instanceof FinanceError && e.status === 503;
    if (!missingMethod && !noAccess) throw e;
  }

  const statuses = z.array(status).safeParse((await call("crm.status.list", { order: { SORT: "ASC" } })).result);
  if (!statuses.success) throw new FinanceError("Битрикс24 вернул некорректный список стадий", 502);
  // Стадии воронки 0 — DEAL_STAGE, остальных — DEAL_STAGE_<id>. Финальные (S/F) — не открытые.
  const stagesOf = (categoryId: string) => statuses.data
    .filter(s => s.ENTITY_ID === (categoryId === "0" ? "DEAL_STAGE" : `DEAL_STAGE_${categoryId}`) && !["S", "F"].includes(s.SEMANTICS ?? ""))
    .sort((a, b) => Number(a.SORT ?? 0) - Number(b.SORT ?? 0)).map(s => ({ id: s.STATUS_ID, name: s.NAME }));

  const byStage = new Map<string, { deals: number; amountMinor: number }>();
  let start = 0, truncated = false;
  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES) { truncated = true; break; }
    const res = await call("crm.deal.list", { filter: { CLOSED: "N" }, select: ["ID", "STAGE_ID", "CATEGORY_ID", "OPPORTUNITY", "CURRENCY_ID"], order: { ID: "ASC" }, start });
    const deals = z.array(deal).safeParse(res.result);
    if (!deals.success) throw new FinanceError("Битрикс24 вернул некорректный список сделок", 502);
    for (const d of deals.data) {
      const v = byStage.get(d.STAGE_ID) ?? { deals: 0, amountMinor: 0 };
      const rub = !d.CURRENCY_ID || d.CURRENCY_ID === "RUB";
      byStage.set(d.STAGE_ID, { deals: v.deals + 1, amountMinor: v.amountMinor + (rub ? crmAmountMinor(d.OPPORTUNITY) : 0) });
    }
    if (res.next === undefined || res.next <= start) break;
    start = res.next;
  }
  const pipelines = categories.map(c => buildPipeline(c.id, c.name, stagesOf(c.id), byStage));
  const stages = pipelines.flatMap(p => p.stages);
  return { pipelines, openDeals: stages.reduce((s, x) => s + x.deals, 0), openAmountMinor: stages.reduce((s, x) => s + x.amountMinor, 0),
    overdueTasks: await overdueTasks(), truncated, fetchedAt: new Date().toISOString() };
}

/** Ждут выполнения или выполняются (REAL_STATUS 2, 3) со сроком в прошлом. Нет прав task — null */
async function overdueTasks(): Promise<number | null> {
  try {
    const res = await call("tasks.task.list", { filter: { "<DEADLINE": new Date().toISOString(), REAL_STATUS: [2, 3] }, select: ["ID"] });
    return res.total ?? null;
  } catch (e) {
    if (e instanceof FinanceError && e.status === 503) return null;
    throw e;
  }
}

async function createDeal(input: CrmLeadInput) {
  const cfg = bitrixConfig();
  const contact = await call("crm.contact.add", { fields: { NAME: input.firstName, ...(input.lastName ? { LAST_NAME: input.lastName } : {}),
    ...(input.phone ? { PHONE: [{ VALUE: input.phone, VALUE_TYPE: "WORK" }] } : {}), SOURCE_DESCRIPTION: "Заявка из Telegram-бота" } });
  const contactId = z.union([z.number(), z.string()]).safeParse(contact.result);
  if (!contactId.success) throw new FinanceError("Битрикс24 не вернул номер контакта", 502);
  const created = await call("crm.deal.add", { fields: { TITLE: input.title, CONTACT_ID: contactId.data, COMMENTS: input.comment,
    SOURCE_DESCRIPTION: "Заявка из Telegram-бота", ...(cfg.categoryId !== null ? { CATEGORY_ID: cfg.categoryId } : {}) } });
  const id = z.union([z.number(), z.string()]).safeParse(created.result);
  if (!id.success) throw new FinanceError("Битрикс24 не вернул номер сделки", 502);
  return { externalId: String(id.data), url: `${cfg.origin}/crm/deal/details/${id.data}/` };
}

export const bitrix24: CrmConnector = { title: "Битрикс24", config: bitrixConfig, summary, createDeal };
