export const CRM_PROVIDERS = ["amocrm", "bitrix24"] as const;
export type CrmProvider = typeof CRM_PROVIDERS[number];
export const isCrmProvider = (value: unknown): value is CrmProvider => (CRM_PROVIDERS as readonly unknown[]).includes(value);

/** Открытые сделки на стадии. Сумма — только рублевые сделки, в копейках */
export type CrmStage = { id: string; name: string; deals: number; amountMinor: number };
export type CrmPipeline = { id: string; name: string; stages: CrmStage[] };

/**
 * Снимок CRM для собственника: сколько денег в открытых сделках и где, и
 * сколько задач просрочено. truncated — CRM большая, прочитана не целиком.
 */
export type CrmSummary = {
  pipelines: CrmPipeline[];
  openDeals: number;
  openAmountMinor: number;
  /** null — у токена или вебхука нет доступа к задачам */
  overdueTasks: number | null;
  truncated: boolean;
  fetchedAt: string;
};

/** Заявка из воронки клуба, переданная в CRM как сделка с контактом */
export type CrmLeadInput = {
  title: string; firstName: string; lastName: string | null; phone: string | null; comment: string;
  /** Ник в Telegram без @ — в карточку контакта ссылкой */
  telegram?: string | null;
  /** «Собственник», «Топ-менеджер» — в должность контакта */
  position?: string | null;
  /** Цена тарифа, рубли */
  price?: number | null;
  tags?: string[];
};
/** contactId и noteId — чтобы потом обновить контакт и анкету в сделке (amoCRM) */
export type CrmCreated = { externalId: string; url: string; contactId?: string | null; noteId?: string | null };
export type CrmDealRef = { externalId: string; contactId: string | null; noteId: string | null };

export type CrmConnector = {
  title: string;
  /** Бросает FinanceError с понятным текстом, если окружение не настроено */
  config: () => unknown;
  summary: () => Promise<CrmSummary>;
  createDeal: (input: CrmLeadInput) => Promise<CrmCreated>;
  /** Обновить уже созданную сделку: название, контакт, анкету. Возвращает новые id контакта и примечания */
  updateDeal?: (ref: CrmDealRef, input: CrmLeadInput) => Promise<{ contactId: string | null; noteId: string | null }>;
};

/** Сумма CRM (рубли, число или строка) в копейки. Для сводки, не для сверки оплат */
export function crmAmountMinor(value: unknown): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value.replace(",", ".")) : 0;
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
}

/** Стадии в порядке воронки, пустые тоже: видно, где сделок нет */
export function buildPipeline(id: string, name: string, stages: Array<{ id: string; name: string }>,
  deals: Map<string, { deals: number; amountMinor: number }>): CrmPipeline {
  return { id, name, stages: stages.map(s => ({ ...s, ...(deals.get(s.id) ?? { deals: 0, amountMinor: 0 }) })) };
}
