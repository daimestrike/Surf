import { z } from "zod";
import { FinanceError } from "../finance/domain";
import { remoteRequest, parseRemoteJson, RemoteError } from "../finance/http";
import { amoConfig } from "./config";
import { buildPipeline, crmAmountMinor, type CrmConnector, type CrmLeadInput, type CrmSummary } from "./types";

/** «Успешно реализовано» и «Закрыто и не реализовано» есть в каждой воронке amoCRM */
const CLOSED_STATUSES = new Set([142, 143]);
const MAX_PAGES = 40;

function amoError(e: unknown): never {
  if (e instanceof RemoteError && e.remoteStatus === 401) throw new FinanceError("amoCRM отклонил токен: проверьте AMOCRM_TOKEN и срок действия ключа", 503);
  if (e instanceof RemoteError && e.remoteStatus === 402) throw new FinanceError("Аккаунт amoCRM не оплачен: API недоступно", 503);
  if (e instanceof RemoteError && e.remoteStatus === 403) throw new FinanceError("У интеграции amoCRM нет прав на это действие", 503);
  throw e;
}

/** Пустой список amoCRM отвечает 204 без тела — это не ошибка, а «ничего нет» */
async function amo(method: "GET" | "POST", path: string, query: Record<string, string> = {}, body?: unknown): Promise<unknown | null> {
  const cfg = amoConfig();
  const url = new URL(`/api/v4/${path}`, cfg.base);
  url.search = new URLSearchParams(query).toString();
  try {
    const raw = await remoteRequest(url, { method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { Accept: "application/json", Authorization: `Bearer ${cfg.token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) } });
    return raw.trim() ? parseRemoteJson(raw) : null;
  } catch (e) { return amoError(e); }
}

const pipelinesSchema = z.object({ _embedded: z.object({ pipelines: z.array(z.object({
  id: z.number(), name: z.string(), is_archive: z.boolean().optional(),
  _embedded: z.object({ statuses: z.array(z.object({ id: z.number(), name: z.string(), sort: z.number().optional() })) }),
})) }) });
const leadsSchema = z.object({ _embedded: z.object({ leads: z.array(z.object({ status_id: z.number(), pipeline_id: z.number(), price: z.union([z.number(), z.string()]).nullish() })) }),
  _links: z.object({ next: z.object({ href: z.string() }).optional() }).optional() });
const tasksSchema = z.object({ _embedded: z.object({ tasks: z.array(z.object({ complete_till: z.number(), is_completed: z.boolean() })) }),
  _links: z.object({ next: z.object({ href: z.string() }).optional() }).optional() });

async function summary(): Promise<CrmSummary> {
  const parsed = pipelinesSchema.safeParse(await amo("GET", "leads/pipelines"));
  if (!parsed.success) throw new FinanceError("amoCRM вернул некорректный список воронок", 502);
  const pipelines = parsed.data._embedded.pipelines.filter(p => !p.is_archive);
  const open = pipelines.flatMap(p => p._embedded.statuses.filter(s => !CLOSED_STATUSES.has(s.id)).map(s => ({ pipeline: p.id, status: s.id })));
  const byStatus = new Map<string, { deals: number; amountMinor: number }>();
  let truncated = false, pages = 0;
  // Фильтр по открытым стадиям: закрытые сделки не читаем вовсе. Пачками — URL не бесконечный.
  for (let offset = 0; offset < open.length && !truncated; offset += 40) {
    const query: Record<string, string> = { limit: "250" };
    open.slice(offset, offset + 40).forEach((s, i) => {
      query[`filter[statuses][${i}][pipeline_id]`] = String(s.pipeline);
      query[`filter[statuses][${i}][status_id]`] = String(s.status);
    });
    for (let page = 1; ; page++) {
      if (++pages > MAX_PAGES) { truncated = true; break; }
      const raw = await amo("GET", "leads", { ...query, page: String(page) });
      if (raw === null) break;
      const leads = leadsSchema.safeParse(raw);
      if (!leads.success) throw new FinanceError("amoCRM вернул некорректный список сделок", 502);
      for (const lead of leads.data._embedded.leads) {
        const key = `${lead.pipeline_id}:${lead.status_id}`, v = byStatus.get(key) ?? { deals: 0, amountMinor: 0 };
        byStatus.set(key, { deals: v.deals + 1, amountMinor: v.amountMinor + crmAmountMinor(lead.price) });
      }
      if (!leads.data._links?.next) break;
    }
  }
  const result = pipelines.map(p => buildPipeline(String(p.id), p.name,
    [...p._embedded.statuses].filter(s => !CLOSED_STATUSES.has(s.id)).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)).map(s => ({ id: `${p.id}:${s.id}`, name: s.name })),
    byStatus));
  return { pipelines: result, ...totals(result), overdueTasks: await overdueTasks(), truncated, fetchedAt: new Date().toISOString() };
}

function totals(pipelines: CrmSummary["pipelines"]) {
  const stages = pipelines.flatMap(p => p.stages);
  return { openDeals: stages.reduce((s, x) => s + x.deals, 0), openAmountMinor: stages.reduce((s, x) => s + x.amountMinor, 0) };
}

/**
 * Фильтра по сроку у задач amoCRM нет — сортируем открытые по сроку и считаем,
 * пока срок в прошлом. Нет прав на задачи — null, сводка остается полезной.
 */
async function overdueTasks(): Promise<number | null> {
  const now = Math.floor(Date.now() / 1000);
  let count = 0;
  try {
    for (let page = 1; page <= MAX_PAGES; page++) {
      const raw = await amo("GET", "tasks", { "filter[is_completed]": "0", "order[complete_till]": "asc", limit: "250", page: String(page) });
      if (raw === null) return count;
      const tasks = tasksSchema.safeParse(raw);
      if (!tasks.success) return null;
      for (const task of tasks.data._embedded.tasks) {
        if (task.complete_till >= now) return count;
        if (!task.is_completed) count++;
      }
      if (!tasks.data._links?.next) return count;
    }
    return count;
  } catch (e) {
    if (e instanceof FinanceError && e.status === 503) return null;
    throw e;
  }
}

async function createDeal(input: CrmLeadInput) {
  const cfg = amoConfig();
  const contact = { first_name: input.firstName, ...(input.lastName ? { last_name: input.lastName } : {}),
    ...(input.phone ? { custom_fields_values: [{ field_code: "PHONE", values: [{ enum_code: "WORK", value: input.phone }] }] } : {}) };
  const raw = await amo("POST", "leads/complex", {}, [{ name: input.title, ...(cfg.pipelineId ? { pipeline_id: cfg.pipelineId } : {}),
    _embedded: { contacts: [contact] } }]);
  const created = z.array(z.object({ id: z.number() })).min(1).safeParse(raw);
  if (!created.success) throw new FinanceError("amoCRM не вернул номер созданной сделки", 502);
  const id = created.data[0].id;
  // Комментарий — примечанием к сделке. Не удалось — сделка уже создана, ссылку не теряем.
  if (input.comment) await amo("POST", "leads/notes", {}, [{ entity_id: id, note_type: "common", params: { text: input.comment } }]).catch(() => null);
  return { externalId: String(id), url: `${cfg.base}/leads/detail/${id}` };
}

export const amocrm: CrmConnector = { title: "amoCRM", config: amoConfig, summary, createDeal };
