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

export function oneCConfig() {
  const base = httpsUrl(required("ONEC_ODATA_URL"));
  if (!base.pathname.endsWith("/odata/standard.odata/")) throw new FinanceError("ONEC_ODATA_URL должен оканчиваться на /odata/standard.odata/", 503);
  const organization = required("ONEC_ORGANIZATION_ID");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(organization)) throw new FinanceError("Укажите GUID организации 1С", 503);
  return { base, username: required("ONEC_ODATA_USERNAME"), password: required("ONEC_ODATA_PASSWORD"),
    organization, templateId: process.env.ONEC_INVOICE_TEMPLATE_ID?.trim() };
}

export function configurationStatus(provider: "alfa" | "onec") {
  try { if (provider === "alfa") alfaConfig(); else oneCConfig(); return { configured: true, configurationError: null }; }
  catch (e) { return { configured: false, configurationError: e instanceof FinanceError ? e.message : "Проверьте настройки подключения" }; }
}

export function sellerConfig() {
  return { name: process.env.FINANCE_SELLER_NAME || "", inn: process.env.FINANCE_SELLER_INN || "",
    requisites: process.env.FINANCE_SELLER_REQUISITES || "" };
}
