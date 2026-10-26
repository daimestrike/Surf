import { FinanceError } from "./domain";

export function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new FinanceError(`Не настроена переменная ${name}`, 503);
  return value;
}

export function httpsUrl(raw: string): URL {
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.hash) throw new FinanceError("Подключение требует URL HTTPS без пароля и фрагмента", 503);
  return url;
}

export function alfaConfig() {
  const encryptionKey = required("FINANCE_ENCRYPTION_KEY");
  if (!/^[a-f0-9]{64}$/i.test(encryptionKey)) throw new FinanceError("FINANCE_ENCRYPTION_KEY должен содержать 64 шестнадцатеричных символа", 503);
  const accountNumber = required("ALFA_ACCOUNT_NUMBER");
  if (!/^\d{20}$/.test(accountNumber)) throw new FinanceError("Укажите 20-значный расчетный счет Альфа-Банка", 503);
  const sandbox = process.env.ALFA_ENVIRONMENT !== "production";
  return {
    api: sandbox ? "https://sandbox.alfabank.ru/api/jp/v1/" : "https://baas.alfabank.ru/api/jp/v1/",
    authorize: sandbox ? "https://id-sandbox.alfabank.ru/oidc/authorize" : "https://id.alfabank.ru/oidc/authorize",
    token: sandbox ? "https://sandbox.alfabank.ru/oidc/token" : "https://baas.alfabank.ru/oidc/token",
    clientId: required("ALFA_CLIENT_ID"), clientSecret: required("ALFA_CLIENT_SECRET"),
    redirectUri: httpsUrl(required("ALFA_REDIRECT_URI")).toString(),
    accountNumber,
    certPath: required("ALFA_TLS_CERT_PATH"), keyPath: required("ALFA_TLS_KEY_PATH"),
    caPath: process.env.ALFA_TLS_CA_PATH,
    passphrase: process.env.ALFA_TLS_KEY_PASSPHRASE,
    scope: process.env.ALFA_SCOPE || "openid transactions",
  };
}

function accountNumber(name: string, bank: string): string {
  const value = required(name);
  if (!/^\d{20}$/.test(value)) throw new FinanceError(`Укажите 20-значный расчетный счет ${bank}`, 503);
  return value;
}

/** Базовый адрес API всегда со слешем на конце: относительные пути не должны терять сегмент */
function apiBase(raw: string): string {
  const url = httpsUrl(raw);
  if (url.search) throw new FinanceError("Адрес API банка указывается без параметров", 503);
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url.toString();
}

/**
 * Точка: выписка в рабочей среде доступна только через OAuth с согласием
 * (личный JWT-ключ отвечает 501). Песочница работает с общим токеном
 * working_token без авторизации. Остаток по счету читается и с JWT-ключом.
 */
export function tochkaConfig() {
  const sandbox = process.env.TOCHKA_ENVIRONMENT !== "production";
  const bic = process.env.TOCHKA_BIC?.trim() || "044525104";
  if (!/^\d{9}$/.test(bic)) throw new FinanceError("TOCHKA_BIC — 9 цифр БИК", 503);
  const clientId = process.env.TOCHKA_CLIENT_ID?.trim(), clientSecret = process.env.TOCHKA_CLIENT_SECRET?.trim();
  if (!sandbox && !clientId) throw new FinanceError("Для рабочего счета Точки нужны TOCHKA_CLIENT_ID и TOCHKA_CLIENT_SECRET (OAuth-приложение)", 503);
  return {
    sandbox,
    api: apiBase(process.env.TOCHKA_API_URL?.trim() || (sandbox ? "https://enter.tochka.com/sandbox/v2/" : "https://enter.tochka.com/uapi/")),
    oauth: "https://enter.tochka.com/connect/",
    clientId: clientId || "", clientSecret: clientId ? required("TOCHKA_CLIENT_SECRET") : clientSecret || "",
    redirectUri: clientId ? httpsUrl(required("TOCHKA_REDIRECT_URI")).toString() : "",
    accountNumber: accountNumber("TOCHKA_ACCOUNT_NUMBER", "Точки"), bic,
    caPath: process.env.TOCHKA_TLS_CA_PATH?.trim() || undefined,
  };
}

/** Т-Бизнес: токен T-API из раздела «Интеграции», без OAuth. */
export function tbankConfig() {
  const sandbox = process.env.TBANK_ENVIRONMENT !== "production";
  return {
    sandbox,
    api: apiBase(process.env.TBANK_API_URL?.trim() || (sandbox ? "https://business.tbank.ru/openapi/sandbox/" : "https://business.tbank.ru/openapi/")),
    token: sandbox ? process.env.TBANK_TOKEN?.trim() || "TBankSandboxToken" : required("TBANK_TOKEN"),
    accountNumber: accountNumber("TBANK_ACCOUNT_NUMBER", "Т-Банка"),
    caPath: process.env.TBANK_TLS_CA_PATH?.trim() || undefined,
  };
}

export function oneCConfig() {
  const base = httpsUrl(required("ONEC_ODATA_URL"));
  if (!base.pathname.endsWith("/odata/standard.odata/")) throw new FinanceError("ONEC_ODATA_URL должен оканчиваться на /odata/standard.odata/", 503);
  const organization = required("ONEC_ORGANIZATION_ID");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(organization)) throw new FinanceError("Укажите GUID организации 1С", 503);
  return { base, username: required("ONEC_ODATA_USERNAME"), password: required("ONEC_ODATA_PASSWORD"),
    organization, templateId: process.env.ONEC_INVOICE_TEMPLATE_ID?.trim() };
}

export const BANK_PROVIDERS = ["alfa", "tochka", "tbank"] as const;
export type BankProvider = typeof BANK_PROVIDERS[number];
/** Порядок обмена: сначала счета из 1С, затем выписки банков для сопоставления */
export const FINANCE_PROVIDERS = ["onec", ...BANK_PROVIDERS] as const;
export type FinanceProvider = typeof FINANCE_PROVIDERS[number];
export const isBankProvider = (provider: string): provider is BankProvider => (BANK_PROVIDERS as readonly string[]).includes(provider);

export function configurationStatus(provider: FinanceProvider) {
  try {
    ({ alfa: alfaConfig, tochka: tochkaConfig, tbank: tbankConfig, onec: oneCConfig })[provider]();
    return { configured: true, configurationError: null };
  }
  catch (e) { return { configured: false, configurationError: e instanceof FinanceError ? e.message : "Проверьте настройки подключения" }; }
}

export function sellerConfig() {
  return { name: process.env.FINANCE_SELLER_NAME || "", inn: process.env.FINANCE_SELLER_INN || "",
    requisites: process.env.FINANCE_SELLER_REQUISITES || "" };
}
