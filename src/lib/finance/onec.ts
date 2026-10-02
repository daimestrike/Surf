import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { Invoice } from "@prisma/client";
import { oneCConfig } from "./config";
import { FinanceError, toMinor, oneCSnapshotSchema, type OneCSnapshot } from "./domain";
import { remoteRequest, parseRemoteJson, RemoteError } from "./http";

type Row = Record<string, unknown>;
const guid = z.string().uuid();
const field = z.string().regex(/^[\p{L}\p{N}_]+$/u);
const mappingSchema = z.object({
  invoiceEntity: field, counterpartyEntity: field, contractEntity: field,
  currencyEntity: field, currencyField: field,
  amountField: field, organizationField: field, payerField: field, contractField: field,
  commentField: field, descriptionField: field.optional(), dueField: field.optional(), archiveField: field.optional(),
  itemsField: field, itemAmountField: field, itemPriceField: field, itemQuantityField: field,
  receipts: z.array(z.object({ entity: field, rowsField: field, invoiceField: field, amountField: field,
    sign: z.union([z.literal(1), z.literal(-1)]), operationField: field.optional(), operationValue: z.string().optional() })).min(1),
});
export type OneCMapping = z.infer<typeof mappingSchema>;

export const DEFAULT_ONEC_MAPPING: OneCMapping = {
  invoiceEntity: "Document_СчетНаОплатуПокупателю", counterpartyEntity: "Catalog_Контрагенты", contractEntity: "Catalog_ДоговорыКонтрагентов",
  currencyEntity: "Catalog_Валюты", currencyField: "ВалютаДокумента_Key",
  amountField: "СуммаДокумента", organizationField: "Организация_Key", payerField: "Контрагент_Key", contractField: "ДоговорКонтрагента_Key",
  commentField: "Комментарий", itemsField: "Товары", itemAmountField: "Сумма", itemPriceField: "Цена", itemQuantityField: "Количество",
  receipts: [
    { entity: "Document_ПоступлениеНаРасчетныйСчет", rowsField: "РасшифровкаПлатежа", invoiceField: "СчетНаОплату", amountField: "СуммаПлатежа", sign: 1 },
    { entity: "Document_ПриходныйКассовыйОрдер", rowsField: "РасшифровкаПлатежа", invoiceField: "СчетНаОплату", amountField: "СуммаПлатежа", sign: 1 },
    { entity: "Document_СписаниеСРасчетногоСчета", rowsField: "РасшифровкаПлатежа", invoiceField: "СчетНаОплату", amountField: "СуммаПлатежа", sign: -1, operationField: "ВидОперации", operationValue: "ВозвратПокупателю" },
    { entity: "Document_РасходныйКассовыйОрдер", rowsField: "РасшифровкаПлатежа", invoiceField: "СчетНаОплату", amountField: "СуммаПлатежа", sign: -1, operationField: "ВидОперации", operationValue: "ВозвратПокупателю" },
  ],
};

export async function loadOneCMapping(): Promise<OneCMapping> {
  const path = process.env.ONEC_MAPPING_PATH;
  if (!path) return DEFAULT_ONEC_MAPPING;
  try { return mappingSchema.parse(JSON.parse(await readFile(path, "utf8"))); }
  catch { throw new FinanceError("Не удалось прочитать ONEC_MAPPING_PATH. Проверьте файл сопоставления полей 1С.", 503); }
}

export function invoiceGuid(id: string): string {
  const hex = createHash("sha256").update(`wbsurf:invoice:${id}`).digest("hex").slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
}

export function extractOneCLocalId(comment: unknown): string | null {
  return /(?:^|\s)WBSURF:([a-zA-Z0-9_-]+)(?=$|\s)/.exec(String(comment ?? ""))?.[1] ?? null;
}

export class OneCClient {
  constructor(private mapping: OneCMapping, private renew: () => Promise<void> = async () => {}) {}

  private async request(resource: string, query: Record<string, string> = {}, body?: Row): Promise<unknown> {
    await this.renew();
    const cfg = oneCConfig(), url = new URL(resource, cfg.base);
    if (url.origin !== cfg.base.origin || !url.pathname.startsWith(cfg.base.pathname)) throw new FinanceError("Недопустимый путь OData", 503);
    url.search = new URLSearchParams({ "$format": "json", ...query }).toString();
    const raw = await remoteRequest(url, { method: body ? "POST" : "GET",
      headers: { Authorization: `Basic ${Buffer.from(`${cfg.username}:${cfg.password}`).toString("base64")}`, Accept: "application/json", "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    return parseRemoteJson(raw);
  }

  async list(entity: string, filter?: string): Promise<Row[]> {
    const result: Row[] = [], seen = new Set<string>(); let skip = 0;
    for (let page = 0; page < 1000; page++) {
      const raw = await this.request(entity, { "$top": "500", "$skip": String(skip), "$orderby": "Ref_Key", ...(filter ? { "$filter": filter } : {}) });
      const parsed = z.object({ value: z.array(z.record(z.string(), z.unknown())) }).safeParse(raw);
      if (!parsed.success) throw new FinanceError("Некорректный ответ списка OData", 502);
      for (const row of parsed.data.value) {
        const id = guid.parse(row.Ref_Key);
        if (seen.has(id)) throw new FinanceError("1С вернула повторную страницу. Полный снимок не применен.", 502);
        seen.add(id);
      }
      result.push(...parsed.data.value); skip += parsed.data.value.length;
      if (parsed.data.value.length < 500) return result;
    }
    throw new FinanceError("Превышен лимит страниц 1С. Уточните организацию и период обмена.", 502);
  }

  async get(entity: string, id: string): Promise<Row | null> {
    guid.parse(id);
    try { return z.record(z.string(), z.unknown()).parse(await this.request(`${entity}(guid'${id}')`)); }
    catch (e) { if (e instanceof RemoteError && e.remoteStatus === 404) return null; throw e; }
  }

  /** Validate fields against actual metadata before reading financial totals or writing. */
  async checkMetadata(): Promise<void> {
    const cfg = oneCConfig();
    const raw = await remoteRequest(new URL("$metadata", cfg.base), {
      headers: { Authorization: `Basic ${Buffer.from(`${cfg.username}:${cfg.password}`).toString("base64")}`, Accept: "application/xml" },
    });
    const types = new Map<string, Set<string>>();
    for (const match of raw.matchAll(/<(?:\w+:)?(?:EntityType|ComplexType)\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?(?:EntityType|ComplexType)>/g)) {
      const name = /\bName=["']([^"']+)["']/.exec(match[1])?.[1];
      if (name) types.set(name, new Set([...match[2].matchAll(/<(?:\w+:)?Property\b[^>]*\bName=["']([^"']+)["']/g)].map(m => m[1])));
    }
    const check = (name: string, properties: string[]) => {
      const fields = types.get(name);
      const missing = properties.filter(p => !fields?.has(p));
      if (!fields || missing.length) throw new FinanceError(`OData: проверьте доступ к ${name} и поля ${missing.join(", ")}. Настройте ONEC_MAPPING_PATH под вашу версию 1С.`, 503);
    };
    const m = this.mapping;
    check(m.invoiceEntity, ["Ref_Key", "Number", "Date", "DeletionMark", m.organizationField, m.amountField, m.payerField, m.commentField, m.itemsField, m.currencyField,
      ...(m.archiveField ? [m.archiveField] : []), ...(m.dueField ? [m.dueField] : []), ...(m.descriptionField ? [m.descriptionField] : [])]);
    check(m.counterpartyEntity, ["Ref_Key", "ИНН", "Description", "DeletionMark"]);
    check(m.currencyEntity, ["Ref_Key", "Code"]);
    for (const r of m.receipts) {
      check(r.entity, ["Ref_Key", "Posted", "DeletionMark", m.organizationField, r.rowsField, ...(r.operationField ? [r.operationField] : [])]);
      const rowType = types.has(`${r.entity}_${r.rowsField}_RowType`) ? `${r.entity}_${r.rowsField}_RowType` : `${r.entity}_${r.rowsField}`;
      const rowFields = types.get(rowType);
      check(rowType, [r.amountField, rowFields?.has(`${r.invoiceField}_Key`) ? `${r.invoiceField}_Key` : r.invoiceField]);
    }
  }

  async snapshots(): Promise<OneCSnapshot[]> {
    await this.checkMetadata();
    const m = this.mapping, cfg = oneCConfig();
    // Full snapshots include DeletionMark and archive state; disappearance is never treated as deletion.
    const filter = `${m.organizationField} eq guid'${cfg.organization}'`;
    const invoices = await this.list(m.invoiceEntity, filter);
    const payments = new Map<string, number>();
    const refunds = new Map<string, number>();
    for (const r of m.receipts) {
      const operation = r.operationField && r.operationValue ? ` and ${r.operationField} eq '${r.operationValue.replace(/'/g, "''")}'` : "";
      const receipts = await this.list(r.entity, `${filter} and Posted eq true and DeletionMark eq false${operation}`);
      for (const document of receipts) {
        const rows = document[r.rowsField];
        if (!Array.isArray(rows)) throw new FinanceError(`В ответе 1С отсутствует табличная часть ${r.rowsField}`, 502);
        for (const unknownRow of rows) {
          const row = z.record(z.string(), z.unknown()).parse(unknownRow);
          const id = String(row[`${r.invoiceField}_Key`] ?? row[r.invoiceField] ?? "");
          if (!guid.safeParse(id).success || id === "00000000-0000-0000-0000-000000000000") continue;
          const amount = toMinor(row[r.amountField]);
          payments.set(id, (payments.get(id) ?? 0) + r.sign * amount);
          if (r.sign < 0) refunds.set(id, (refunds.get(id) ?? 0) + amount);
        }
      }
    }
    const counterparties = new Map<string, Row>();
    const currencies = new Map<string, Row>();
    const result: OneCSnapshot[] = [];
    for (const row of invoices) {
      const id = guid.parse(row.Ref_Key), payerId = String(row[m.payerField]);
      const currencyId = guid.parse(row[m.currencyField]);
      if (!currencies.has(currencyId)) {
        const currency = await this.get(m.currencyEntity, currencyId);
        if (!currency || typeof currency.Code !== "string") throw new FinanceError("Не удалось определить валюту счета 1С", 502);
        currencies.set(currencyId, currency);
      }
      if (!["643", "RUB", "RUR"].includes(String(currencies.get(currencyId)?.Code).trim())) continue;
      if (!counterparties.has(payerId)) counterparties.set(payerId, (await this.get(m.counterpartyEntity, payerId)) ?? {});
      const payer = counterparties.get(payerId)!;
      if (typeof row.DeletionMark !== "boolean" || (m.archiveField && typeof row[m.archiveField] !== "boolean")) throw new FinanceError("1С не вернула признак архива или удаления счета", 502);
      const archived = row.DeletionMark || (m.archiveField ? row[m.archiveField] === true : false);
      result.push(oneCSnapshotSchema.parse({ id, number: String(row.Number), localId: extractOneCLocalId(row[m.commentField]),
        amountMinor: toMinor(row[m.amountField]), paidMinor: Math.max(0, payments.get(id) ?? 0), issuedAt: String(row.Date),
        refundMinor: refunds.get(id) ?? 0,
        dueAt: m.dueField && row[m.dueField] && !String(row[m.dueField]).startsWith("0001-01-01") ? String(row[m.dueField]) : null,
        dueKnown: !!m.dueField, archived,
        archiveReason: row.DeletionMark ? "Пометка удаления в 1С" : archived ? "Архив в 1С" : null,
        payerName: String(payer.Description ?? ""), payerInn: payer.ИНН ? String(payer.ИНН).trim() : null,
        description: m.descriptionField ? String(row[m.descriptionField] ?? "") : String(row[m.commentField] ?? `Счет № ${row.Number}`),
      }));
    }
    return result;
  }

  /** Stable Ref_Key plus a local ID marker make retries after timeout idempotent. */
  async createInvoice(invoice: Invoice): Promise<{ id: string; number: string }> {
    const cfg = oneCConfig(), m = this.mapping, id = invoice.oneCId || invoiceGuid(invoice.id);
    const existing = await this.get(m.invoiceEntity, id);
    if (existing) {
      if (extractOneCLocalId(existing[m.commentField]) !== invoice.id) throw new FinanceError("GUID счета 1С занят другим документом", 409);
      if (existing[m.organizationField] !== cfg.organization || toMinor(existing[m.amountField]) !== invoice.amountMinor || existing.DeletionMark === true) throw new FinanceError("Найденный счет 1С отличается от отправленного. Проверьте организацию, сумму и архив.", 409);
      return { id, number: String(existing.Number) };
    }
    await this.checkMetadata();
    if (!cfg.templateId) throw new FinanceError("Для выставления счетов укажите ONEC_INVOICE_TEMPLATE_ID — образец счета с одной строкой услуги", 503);
    const template = await this.get(m.invoiceEntity, cfg.templateId);
    if (!template || template.DeletionMark || template[m.organizationField] !== cfg.organization) throw new FinanceError("Образец счета 1С не найден или принадлежит другой организации", 503);
    const currency = await this.get(m.currencyEntity, guid.parse(template[m.currencyField]));
    if (!currency || !["643", "RUB", "RUR"].includes(String(currency.Code).trim())) throw new FinanceError("Образец счета 1С должен быть в рублях", 409);
    if (!invoice.payerInn) throw new FinanceError("Для счета 1С заполните ИНН плательщика в карточке резидента", 409);
    const parties = await this.list(m.counterpartyEntity, `ИНН eq '${invoice.payerInn.replace(/'/g, "''")}' and DeletionMark eq false`);
    if (parties.length !== 1) throw new FinanceError("В 1С должен быть один действующий контрагент с ИНН плательщика. Создайте или уточните контрагента в 1С.", 409);
    const payerId = guid.parse(parties[0].Ref_Key);
    let contractId = template[m.contractField];
    if (payerId !== template[m.payerField]) {
      const contracts = await this.list(m.contractEntity, `Owner_Key eq guid'${payerId}' and ${m.organizationField} eq guid'${cfg.organization}' and DeletionMark eq false`);
      if (contracts.length !== 1) throw new FinanceError("Для плательщика нужен один действующий договор с вашей организацией в 1С", 409);
      contractId = guid.parse(contracts[0].Ref_Key);
    }
    const items = template[m.itemsField];
    if (!Array.isArray(items) || items.length !== 1) throw new FinanceError("Образец счета 1С должен содержать одну строку услуги", 503);
    const item = z.record(z.string(), z.unknown()).parse(items[0]);
    for (const f of [m.itemAmountField, m.itemPriceField, m.itemQuantityField]) if (!(f in item)) throw new FinanceError(`В образце счета отсутствует поле ${f}`, 503);
    // Tax behavior belongs to the approved 1C template; automatic copying of tax amounts is unsafe.
    if (toMinor(item.СуммаНДС ?? 0) !== 0 || (item.СтавкаНДС && item.СтавкаНДС !== "БезНДС")) throw new FinanceError("Автовыставление поддерживает образец услуги без НДС. Для другого режима нужен согласованный шаблон расчета НДС.", 409);
    const cleanAnnotations = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(cleanAnnotations);
      if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).filter(([key]) => !key.startsWith("odata.") && !key.includes("@")).map(([key, entry]) => [key, cleanAnnotations(entry)]));
      return value;
    };
    const strip = (source: Row): Row => Object.fromEntries(Object.entries(cleanAnnotations(source) as Row).filter(([key]) => !["DataVersion", "Posted", "DeletionMark", "Ref_Key", "Number", "Date"].includes(key)));
    const body: Row = { ...strip(template), Ref_Key: id, Date: new Date(invoice.issuedAt.getTime() + 3 * 3600_000).toISOString().slice(0, 19),
      [m.organizationField]: cfg.organization, [m.payerField]: payerId, [m.contractField]: contractId,
      [m.amountField]: invoice.amountMinor / 100, [m.commentField]: `WBSURF:${invoice.id}\n${invoice.description}`,
      [m.itemsField]: [{ ...strip(item), LineNumber: 1, [m.itemQuantityField]: 1, [m.itemPriceField]: invoice.amountMinor / 100, [m.itemAmountField]: invoice.amountMinor / 100 }],
    };
    if (m.descriptionField) body[m.descriptionField] = invoice.description;
    if (m.dueField) body[m.dueField] = invoice.dueAt ? new Date(invoice.dueAt.getTime() + 3 * 3600_000).toISOString().slice(0, 19) : "0001-01-01T00:00:00";
    const raw = z.record(z.string(), z.unknown()).parse(await this.request(m.invoiceEntity, {}, body));
    if (guid.parse(raw.Ref_Key) !== id || !raw.Number) throw new FinanceError("1С не подтвердила номер созданного счета", 502);
    return { id, number: String(raw.Number) };
  }
}
