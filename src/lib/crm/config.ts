import { FinanceError } from "../finance/domain";
import { httpsUrl, required } from "../finance/config";

function optionalId(name: string): number | null {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  if (!/^\d+$/.test(raw)) throw new FinanceError(`${name} — числовой идентификатор`, 503);
  return Number(raw);
}

/**
 * amoCRM: долгосрочный токен приватной интеграции (Настройки → Интеграции →
 * Создать интеграцию → Ключи и доступы). Адрес аккаунта — без пути.
 */
export function amoConfig() {
  const base = httpsUrl(required("AMOCRM_BASE_URL"));
  if (base.pathname !== "/" || base.search) throw new FinanceError("AMOCRM_BASE_URL — адрес аккаунта без пути, например https://company.amocrm.ru", 503);
  return { base: base.origin, token: required("AMOCRM_TOKEN"), pipelineId: optionalId("AMOCRM_PIPELINE_ID") };
}

/**
 * Битрикс24: входящий вебхук с правами crm (и task — для просроченных задач).
 * Адрес вебхука — секрет: в ответы и журналы он не попадает.
 */
export function bitrixConfig() {
  const raw = required("BITRIX24_WEBHOOK_URL");
  const url = httpsUrl(raw.endsWith("/") ? raw : `${raw}/`);
  if (!/^\/rest\/\d+\/[A-Za-z0-9]+\/$/.test(url.pathname) || url.search) throw new FinanceError("BITRIX24_WEBHOOK_URL — адрес вида https://портал.bitrix24.ru/rest/1/код/", 503);
  return { webhook: url.toString(), origin: url.origin, categoryId: optionalId("BITRIX24_CATEGORY_ID") };
}
