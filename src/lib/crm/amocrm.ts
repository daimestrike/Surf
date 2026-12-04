import { z } from "zod";
import { FinanceError } from "../finance/domain";
import { remoteRequest, parseRemoteJson, RemoteError } from "../finance/http";
import { amoConfig } from "./config";
import { buildPipeline, crmAmountMinor, type CrmConnector, type CrmDealRef, type CrmLeadInput, type CrmSummary } from "./types";

/** «Успешно реализовано» и «Закрыто и не реализовано» есть в каждой воронке amoCRM */
const CLOSED_STATUSES = new Set([142, 143]);
const MAX_PAGES = 40;

function amoError(e: unknown): never {
  if (e instanceof RemoteError && e.remoteStatus === 401) throw new FinanceError("amoCRM отклонил токен: проверьте AMOCRM_TOKEN и срок действия ключа", 503);
  if (e instanceof RemoteError && e.remoteStatus === 402) throw new FinanceError("Аккаунт amoCRM не оплачен: API недоступно", 503);
  if (e instanceof RemoteError && e.remoteStatus === 403) throw new FinanceError("У интеграции amoCRM нет прав на это действие", 503);
  throw e;
}

type Transport = typeof remoteRequest;
let transport: Transport = remoteRequest;
/** Для тестов: подменить HTTP-запросы к amoCRM. Без аргумента — вернуть настоящие */
export function setAmoTransport(fn?: Transport) { transport = fn ?? remoteRequest; fieldsCache = null; }

/** Пустой список amoCRM отвечает 204 без тела — это не ошибка, а «ничего нет» */
async function amo(method: "GET" | "POST" | "PATCH", path: string, query: Record<string, string> = {}, body?: unknown): Promise<unknown | null> {
  const cfg = amoConfig();
  const url = new URL(`/api/v4/${path}`, cfg.base);
  url.search = new URLSearchParams(query).toString();
  try {
    const raw = await transport(url, { method, body: body === undefined ? undefined : JSON.stringify(body),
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

// ─── Сделки из заявок ────────────────────────────────────────────────────────

const digits = (phone: string) => phone.replace(/\D/g, "").slice(-10);
const customFieldsSchema = z.object({ _embedded: z.object({ custom_fields: z.array(z.object({ id: z.number(), name: z.string(), type: z.string(), code: z.string().nullish() })) }) });
let fieldsCache: { at: number; telegram: number | null } | null = null;

/** Поле «Telegram» у контакта: в каждом аккаунте у него свой номер, ищем по названию */
async function telegramField(): Promise<number | null> {
  if (fieldsCache && Date.now() - fieldsCache.at < 10 * 60_000) return fieldsCache.telegram;
  let telegram: number | null = null;
  try {
    const parsed = customFieldsSchema.safeParse(await amo("GET", "contacts/custom_fields", { limit: "250" }));
    if (parsed.success) telegram = parsed.data._embedded.custom_fields.find(f => /^telegram$/i.test(f.name.trim()) && ["url", "text"].includes(f.type))?.id ?? null;
  } catch { telegram = null; }
  fieldsCache = { at: Date.now(), telegram };
  return telegram;
}

async function contactFields(input: CrmLeadInput) {
  const fields: unknown[] = [];
  if (input.phone) fields.push({ field_code: "PHONE", values: [{ enum_code: "WORK", value: input.phone }] });
  if (input.position) fields.push({ field_code: "POSITION", values: [{ value: input.position }] });
  const tg = input.telegram ? await telegramField() : null;
  if (tg && input.telegram) fields.push({ field_id: tg, values: [{ value: `https://t.me/${input.telegram}` }] });
  return { first_name: input.firstName, ...(input.lastName ? { last_name: input.lastName } : {}), ...(fields.length ? { custom_fields_values: fields } : {}) };
}

const contactsSchema = z.object({ _embedded: z.object({ contacts: z.array(z.object({ id: z.number(),
  custom_fields_values: z.array(z.object({ field_id: z.number().nullish(), field_code: z.string().nullish(), values: z.array(z.object({ value: z.unknown() })) })).nullish() })) }) });

/**
 * Контакт с тем же телефоном уже есть (оставил заявку на сайте) — сделку
 * вешаем на него, второй контакт не заводим. Нет телефона — ищем по Telegram
 */
async function contactByPhone(phone: string): Promise<number | null> {
  const want = digits(phone);
  if (want.length < 10) return null;
  const parsed = contactsSchema.safeParse(await amo("GET", "contacts", { query: want, limit: "10" }));
  if (!parsed.success) return null;
  const hits = parsed.data._embedded.contacts.filter(c => (c.custom_fields_values ?? []).some(f => f.field_code === "PHONE" && f.values.some(v => digits(String(v.value)) === want)));
  return hits.length === 1 ? hits[0].id : null;
}

/** Ник из любого вида записи: «@Nick», «t.me/nick», «https://t.me/nick» → «nick» */
export const telegramNick = (v: string) =>
  v.trim().replace(/^https?:\/\//i, "").replace(/^(www\.)?(t|telegram)\.me\//i, "").replace(/^@/, "").replace(/[/?#].*$/, "").toLowerCase();

/**
 * Телефона нет (в боте его часто не оставляют), но человек уже есть в amoCRM
 * с тем же Telegram — сделку тоже вешаем на него, дубль контакта не заводим.
 * Ищем полнотекстом по нику и сверяем само поле «Telegram»: совпадение в
 * имени или примечании не считается. Ошибка поиска не мешает завести сделку
 */
async function contactByTelegram(nick: string): Promise<number | null> {
  const want = telegramNick(nick);
  if (want.length < 4) return null;
  const field = await telegramField();
  if (!field) return null;
  try {
    const parsed = contactsSchema.safeParse(await amo("GET", "contacts", { query: want, limit: "10" }));
    if (!parsed.success) return null;
    const hits = parsed.data._embedded.contacts.filter(c => (c.custom_fields_values ?? []).some(f => f.field_id === field && f.values.some(v => telegramNick(String(v.value)) === want)));
    return hits.length === 1 ? hits[0].id : null;
  } catch { return null; }
}

const notesSchema = z.object({ _embedded: z.object({ notes: z.array(z.object({ id: z.number() })).min(1) }) });

async function addNote(dealId: string, text: string): Promise<string | null> {
  const parsed = notesSchema.safeParse(await amo("POST", "leads/notes", {}, [{ entity_id: Number(dealId), note_type: "common", params: { text } }]));
  return parsed.success ? String(parsed.data._embedded.notes[0].id) : null;
}

/**
 * Сделка с контактом и анкетой примечанием. contactId возвращаем, только если
 * контакт завели мы: чужой (с сайта) потом не трогаем
 */
async function createDeal(input: CrmLeadInput) {
  const cfg = amoConfig();
  const existing = (input.phone ? await contactByPhone(input.phone) : null)
    ?? (input.telegram ? await contactByTelegram(input.telegram) : null);
  const contact = existing ? { id: existing } : await contactFields(input);
  const raw = await amo("POST", "leads/complex", {}, [{ name: input.title,
    ...(cfg.pipelineId ? { pipeline_id: cfg.pipelineId } : {}),
    ...(input.price ? { price: Math.round(input.price) } : {}),
    _embedded: { contacts: [contact], ...(input.tags?.length ? { tags: input.tags.map(name => ({ name })) } : {}) } }]);
  const created = z.array(z.object({ id: z.number(), contact_id: z.number().nullish() })).min(1).safeParse(raw);
  if (!created.success) throw new FinanceError("amoCRM не вернул номер созданной сделки", 502);
  const id = String(created.data[0].id);
  // Анкета — примечанием к сделке. Не удалось — сделка уже создана, ссылку не теряем
  const noteId = input.comment ? await addNote(id, input.comment).catch(() => null) : null;
  return { externalId: id, url: `${cfg.base}/leads/detail/${id}`, noteId,
    contactId: existing ? null : created.data[0].contact_id ? String(created.data[0].contact_id) : null };
}

/**
 * Анкета изменилась: переписываем примечание и свой контакт (телефон пришёл
 * позже, ник, роль). Название, сумму, этап и теги сделки не трогаем — их ведёт менеджер в amoCRM
 */
async function updateDeal(ref: CrmDealRef, input: CrmLeadInput) {
  let noteId = ref.noteId;
  if (noteId) {
    try {
      await amo("PATCH", "leads/notes", {}, [{ id: Number(noteId), entity_id: Number(ref.externalId), note_type: "common", params: { text: input.comment } }]);
    } catch (e) {
      // Примечание удалили руками — пишем новое
      if (e instanceof RemoteError && e.remoteStatus === 404) noteId = null; else throw e;
    }
  }
  if (!noteId && input.comment) noteId = await addNote(ref.externalId, input.comment);
  if (ref.contactId) await amo("PATCH", `contacts/${Number(ref.contactId)}`, {}, await contactFields(input));
  return { contactId: ref.contactId, noteId };
}

export const amocrm: CrmConnector = { title: "amoCRM", config: amoConfig, summary, createDeal, updateDeal };
