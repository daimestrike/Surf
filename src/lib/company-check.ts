import { z } from "zod";

/**
 * Проверка юрлица по ИНН через ЕГРЮЛ/ЕГРИП — для стадии «Верификация».
 *
 * Основной источник — checko.ru (CHECKO_API_KEY): реестр, руководители и
 * учредители, бухотчётность, ФССП, арбитраж, налоги. Бесплатно 100 запросов
 * в сутки, одна проверка тратит четыре. ofdata.ru (OFDATA_API_KEY) — тот же
 * формат API и тот же код, второй ключ на случай исчерпания лимита; финансы
 * там только на платном тарифе.
 *
 * Резерв — DaData findById/party (DADATA_API_KEY, бесплатно 10 000/сутки):
 * только реестровая часть, без людей и цифр. Используется, если ключа ofdata нет.
 *
 * Ответ сохраняем нормализованным (CompanyCheck) в JSON-поле карточки, чтобы
 * менеджер видел цифры без повторных запросов. Поверх — авто-флаги: что в
 * анкете лида расходится с реестром. Вердикт всё равно ставит человек.
 */

export interface CompanyPerson {
  name: string;
  post?: string;
  inn?: string;
  /** Руководитель дисквалифицирован (ЕГРЮЛ ведёт такой реестр) */
  disqualified?: boolean;
}

export interface CompanyFounder {
  name: string;
  inn?: string;
  type: "LEGAL" | "PHYSICAL";
  /** Доля в процентах или рублях — как отдал реестр */
  share?: string;
}

export interface CompanyFinance {
  year?: number;
  taxSystem?: string;
  /** Доходы за год, ₽ */
  income?: number;
  /** Расходы за год, ₽ */
  expense?: number;
  /** Выручка, ₽ (для ЮЛ из бухотчётности) */
  revenue?: number;
  /** Недоимка по налогам, ₽ */
  debt?: number;
  /** Штрафы, ₽ */
  penalty?: number;
}

export interface CompanyLicense {
  number?: string;
  issuedAt?: string;
  validTo?: string;
  authority?: string;
  activities: string[];
}

export interface CompanyEnforcement {
  number?: string;
  date?: string;
  subject?: string;
  sum?: number;
  /** Остаток долга, ₽ */
  rest?: number;
}

export interface CompanyLegalCase {
  number?: string;
  date?: string;
  court?: string;
  /** Роль в деле: истец / ответчик / третье лицо */
  role?: string;
  sum?: number;
  url?: string;
}

export interface CompanyCheck {
  source: "checko" | "ofdata" | "dadata";
  checkedAt: string;
  inn: string;
  /** Не нашли в реестре — остальные поля пустые */
  found: boolean;
  /** LEGAL — юрлицо, INDIVIDUAL — ИП */
  type?: "LEGAL" | "INDIVIDUAL";
  name?: string;
  fullName?: string;
  /** Организационно-правовая форма: ООО, ИП, АО… */
  opf?: string;
  ogrn?: string;
  kpp?: string;
  registeredAt?: string;
  /** Полных лет с регистрации на момент проверки */
  ageYears?: number;
  /** ACTIVE | LIQUIDATING | LIQUIDATED | BANKRUPT | REORGANIZING */
  status?: string;
  liquidatedAt?: string;
  /** Дата актуальности выписки в реестре */
  actualityDate?: string;
  address?: string;
  /** Руководитель ЮЛ или сам ИП */
  head?: CompanyPerson;
  managers: CompanyPerson[];
  founders: CompanyFounder[];
  okved?: { code: string; name?: string };
  okveds: Array<{ code: string; name?: string }>;
  capital?: number;
  employeeCount?: number;
  branchCount?: number;
  finance?: CompanyFinance;
  licenses: CompanyLicense[];
  phones: string[];
  emails: string[];
  /** Гражданство ИП, если реестр отдал */
  citizenship?: string;
  /** Категория МСП: микро / малое / среднее */
  smbCategory?: string;
  /** Налоговые режимы: УСН, ПСН… */
  taxModes: string[];
  /** Уплачено налогов за год, ₽ */
  taxesPaid?: number;
  taxesYear?: number;
  /** Чистая прибыль за отчётный год, ₽ */
  netProfit?: number;
  /** Активы (баланс), ₽ */
  assets?: number;
  /** Выручка по годам — история для тренда */
  revenueHistory: Array<{ year: number; revenue?: number; netProfit?: number }>;
  /** ФССП: открытые исполнительные производства */
  enforcements: { count: number; total?: number; rest?: number; items: CompanyEnforcement[] };
  /** Арбитраж: сколько дел и последние */
  legalCases: { count: number; asDefendant: number; totalClaims?: number; items: CompanyLegalCase[] };
  /** Стоп-факторы из реестров ФНС/ФАС */
  risk: {
    massHead?: boolean;
    massFounder?: boolean;
    massAddress?: boolean;
    unreliableAddress?: boolean;
    unfairSupplier?: boolean;
    bankruptcy?: boolean;
    disqualified?: boolean;
    illegalFinance?: boolean;
    sanctions?: boolean;
  };
  /** Расхождения анкеты с реестром — что проверить руками */
  flags: CompanyFlag[];
  /** Чего не хватило: например, финансы недоступны на тарифе */
  notes: string[];
}

export interface CompanyFlag {
  level: "warn" | "bad";
  text: string;
}

/** Данные из анкеты, с которыми сверяем выписку */
export interface CompanyCheckInput {
  inn: string;
  legalType?: string | null;
  legalName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
}

export class CompanyCheckError extends Error {}

export function normalizeInn(raw: string | null | undefined): string | null {
  const d = String(raw ?? "").replace(/\D/g, "");
  return d.length === 10 || d.length === 12 ? d : null;
}

export async function checkCompany(input: CompanyCheckInput): Promise<CompanyCheck> {
  const inn = normalizeInn(input.inn);
  if (!inn) throw new CompanyCheckError("ИНН — 10 цифр у ООО или 12 у ИП");

  const check = process.env.CHECKO_API_KEY
    ? await fromOfdata(inn, process.env.CHECKO_API_KEY, "checko")
    : process.env.OFDATA_API_KEY
      ? await fromOfdata(inn, process.env.OFDATA_API_KEY, "ofdata")
      : process.env.DADATA_API_KEY
        ? await fromDadata(inn, process.env.DADATA_API_KEY)
        : null;
  if (!check) throw new CompanyCheckError("Не задан CHECKO_API_KEY (или OFDATA_API_KEY / DADATA_API_KEY)");

  if (check.found) {
    if (check.registeredAt) check.ageYears = Math.floor((Date.now() - new Date(check.registeredAt).getTime()) / (365.25 * 864e5));
    check.flags = [...computeFlags(check, input), ...check.flags];
  }
  return check;
}

function empty(inn: string, source: CompanyCheck["source"], checkedAt: string): CompanyCheck {
  return {
    source, checkedAt, inn, found: false, managers: [], founders: [], okveds: [], licenses: [], phones: [], emails: [],
    taxModes: [], revenueHistory: [], enforcements: { count: 0, items: [] }, legalCases: { count: 0, asDefendant: 0, items: [] },
    risk: {}, flags: [], notes: [],
  };
}

/* ─── checko.ru / ofdata.ru — один формат API ─────────────────────────────── */

type OfdataLike = "checko" | "ofdata";
const OFDATA_HOST: Record<OfdataLike, string> = { checko: "https://api.checko.ru/v2", ofdata: "https://api.ofdata.ru/v2" };

/* eslint-disable @typescript-eslint/no-explicit-any */
async function ofdata(method: string, key: string, inn: string, provider: OfdataLike): Promise<any | null> {
  let res: Response;
  try {
    res = await fetch(`${OFDATA_HOST[provider]}/${method}?key=${encodeURIComponent(key)}&inn=${inn}`, {
      headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new CompanyCheckError(`${provider} не отвечает — попробуйте позже`);
  }
  const json = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) throw new CompanyCheckError(`${provider} отклонил ключ — проверьте ${provider.toUpperCase()}_API_KEY`);
  if (res.status === 429) throw new CompanyCheckError(`Дневной лимит ${provider} исчерпан (100 запросов)`);
  if (res.status === 404) return null;
  if (!res.ok) throw new CompanyCheckError(json?.meta?.message || `${provider} вернул ${res.status}`);
  return json;
}

async function fromOfdata(inn: string, key: string, provider: OfdataLike): Promise<CompanyCheck> {
  const checkedAt = new Date().toISOString();
  const isIp = inn.length === 12;
  const main = await ofdata(isIp ? "entrepreneur" : "company", key, inn, provider);
  const d = main?.data;
  if (!d || (!d.ОГРН && !d.ОГРНИП)) {
    const c = empty(inn, provider, checkedAt);
    c.flags.push({ level: "bad", text: "ИНН не найден в ЕГРЮЛ/ЕГРИП" });
    return c;
  }

  // Остальное — параллельно; провал одного источника не валит проверку
  const [fin, enf, cases] = await Promise.all([
    isIp ? null : ofdata("finances", key, inn, provider).catch(() => null),
    ofdata("enforcements", key, inn, provider).catch(() => null),
    ofdata("legal-cases", key, inn, provider).catch(() => null),
  ]);

  const c = empty(inn, provider, checkedAt);
  c.found = true;
  c.type = isIp ? "INDIVIDUAL" : "LEGAL";
  c.name = isIp ? `ИП ${d.ФИО ?? ""}`.trim() : d.НаимСокр || d.НаимПолн || undefined;
  c.fullName = isIp ? d.ФИО || undefined : d.НаимПолн || undefined;
  c.opf = isIp ? "ИП" : d.ОКОПФ?.Наим || undefined;
  c.ogrn = d.ОГРН || d.ОГРНИП || undefined;
  c.kpp = d.КПП || undefined;
  c.registeredAt = d.ДатаРег || undefined;
  c.status = ofdataStatus(d.Статус);
  c.liquidatedAt = d.ДатаЛикв || undefined;
  c.actualityDate = d.ДатаВып || undefined;
  c.address = isIp ? [d.Регион?.Наим, d.НасПункт].filter(Boolean).join(", ") || undefined : d.ЮрАдрес?.АдресРФ || undefined;
  c.citizenship = d.Гражд?.Наим || d.Гражд || undefined;

  if (isIp) {
    c.head = { name: d.ФИО || "", inn };
  } else {
    const heads = (d.Руковод ?? []).filter((m: any) => m.ФИО);
    c.managers = heads.map((m: any) => ({ name: m.ФИО, post: m.НаимДолжн || undefined, inn: m.ИНН || undefined, disqualified: m.ДисквЛицо || undefined }));
    c.head = c.managers[0];
    if (d.УпрОрг?.НаимСокр) c.head = { name: d.УпрОрг.НаимСокр, post: "Управляющая компания", inn: d.УпрОрг.ИНН || undefined };
    const share = (x: any) => x?.Доля?.Процент != null ? `${x.Доля.Процент}%` : x?.Доля?.Номинал != null ? `${x.Доля.Номинал} ₽` : undefined;
    c.founders = [
      ...(d.Учред?.ФЛ ?? []).filter((f: any) => f.ФИО).map((f: any) => ({ name: f.ФИО, inn: f.ИНН || undefined, type: "PHYSICAL" as const, share: share(f) })),
      ...(d.Учред?.РосОрг ?? []).filter((f: any) => f.НаимСокр).map((f: any) => ({ name: f.НаимСокр, inn: f.ИНН || undefined, type: "LEGAL" as const, share: share(f) })),
      ...(d.Учред?.ИнОрг ?? []).filter((f: any) => f.Наим || f.НаимСокр).map((f: any) => ({ name: f.Наим || f.НаимСокр, type: "LEGAL" as const, share: share(f) })),
    ];
    if ((d.Руковод ?? []).some((m: any) => m.ОгрДоступ)) c.notes.push("Сведения о руководителях и учредителях скрыты ФНС (ограниченный доступ)");
  }

  c.okved = d.ОКВЭД?.Код ? { code: d.ОКВЭД.Код, name: d.ОКВЭД.Наим || undefined } : undefined;
  c.okveds = [c.okved, ...(d.ОКВЭДДоп ?? []).map((o: any) => ({ code: o.Код, name: o.Наим || undefined }))].filter(Boolean) as CompanyCheck["okveds"];
  c.capital = typeof d.УстКап?.Сумма === "number" ? d.УстКап.Сумма : undefined;
  c.employeeCount = typeof d.СЧР === "number" ? d.СЧР : undefined;
  c.branchCount = Array.isArray(d.Подразд?.Филиал) ? d.Подразд.Филиал.length : undefined;
  c.smbCategory = d.РМСП?.Кат ? String(d.РМСП.Кат).toLowerCase() : undefined;
  c.taxModes = d.Налоги?.ОсобРежим ?? [];
  c.taxesPaid = typeof d.Налоги?.СумУпл === "number" ? d.Налоги.СумУпл : undefined;
  c.taxesYear = typeof d.Налоги?.Год === "number" ? d.Налоги.Год : undefined;
  c.licenses = (d.Лиценз ?? []).map((l: any) => ({
    number: l.Номер || undefined, issuedAt: l.Дата || undefined, validTo: l.ДатаОконч || undefined,
    authority: l.ЛицОрг || undefined, activities: l.ВидДеят ?? (l.Наим ? [l.Наим] : []),
  }));
  c.phones = d.Контакты?.Тел ?? [];
  c.emails = d.Контакты?.Емэйл ?? [];

  c.risk = {
    massHead: Boolean(d.МассРуковод), massFounder: Boolean(d.МассУчред),
    massAddress: Boolean(d.ЮрАдрес?.МассАдрес), unreliableAddress: Boolean(d.ЮрАдрес?.Недост),
    unfairSupplier: Boolean(d.НедобПост), bankruptcy: Array.isArray(d.ЕФРСБ) && d.ЕФРСБ.length > 0,
    disqualified: Boolean(d.ДисквЛица) || c.managers.some(m => m.disqualified),
    illegalFinance: Boolean(d.НелегалФин), sanctions: Boolean(d.Санкции),
  };

  // Финансы: год → коды строк БФО. 2110 выручка, 2400 чистая прибыль, 1600 активы, 2200 прибыль от продаж
  const fd = fin?.data;
  if (fd && typeof fd === "object") {
    const years = Object.keys(fd).filter(y => /^\d{4}$/.test(y) && fd[y] && typeof fd[y] === "object").sort();
    c.revenueHistory = years.map(y => ({ year: Number(y), revenue: num(fd[y]["2110"]), netProfit: num(fd[y]["2400"]) }));
    const last = years[years.length - 1];
    if (last) {
      c.finance = { year: Number(last), revenue: num(fd[last]["2110"]), income: num(fd[last]["2110"]), expense: num(fd[last]["2120"]) };
      c.netProfit = num(fd[last]["2400"]);
      c.assets = num(fd[last]["1600"]);
    }
    const locked = Object.values(fd).some(v => typeof v === "string" && /тариф/i.test(v));
    if (locked) c.notes.push(`Финансовая отчётность недоступна на бесплатном тарифе ${provider}`);
  } else if (!isIp) {
    c.notes.push("Финансовая отчётность не получена");
  }
  if (isIp) c.notes.push("ИП не сдают бухотчётность — выручки в реестрах нет");

  const ed = enf?.data;
  if (ed) {
    c.enforcements = {
      count: num(ed.ОбщКолич) ?? (ed.Записи?.length ?? 0), total: num(ed.ОбщСум), rest: num(ed.ОстЗадолж),
      items: (ed.Записи ?? []).slice(0, 5).map((r: any) => ({ number: r.ИспПрНомер, date: r.ИспПрДата, subject: r.ПредмИсп, sum: num(r.СумДолг), rest: num(r.ОстЗадолж) })),
    };
  }
  const ld = cases?.data;
  if (ld) {
    const items: any[] = ld.Записи ?? [];
    const myInn = inn;
    const roleOf = (r: any) => (r.Отв ?? []).some((x: any) => x.ИНН === myInn) ? "ответчик" : (r.Ист ?? []).some((x: any) => x.ИНН === myInn) ? "истец" : "третье лицо";
    c.legalCases = {
      count: num(ld.ЗапВсего) ?? items.length, totalClaims: num(ld.ОбщСуммИск),
      asDefendant: items.filter(r => roleOf(r) === "ответчик").length,
      items: items.slice(0, 5).map(r => ({ number: r.Номер, date: r.Дата, court: r.Суд, role: roleOf(r), sum: num(r.СуммИск), url: r.СтрКАД })),
    };
  }

  return c;
}

const num = (v: any) => (typeof v === "number" ? v : undefined);

function ofdataStatus(s: any): string | undefined {
  const t = String(s?.Наим ?? "").toLowerCase();
  if (!t) return undefined;
  if (t.startsWith("действ")) return "ACTIVE";
  if (t.includes("ликвидац") || t.includes("прекращ") && t.includes("процесс")) return "LIQUIDATING";
  if (t.includes("банкрот")) return "BANKRUPT";
  if (t.includes("реорган")) return "REORGANIZING";
  return "LIQUIDATED";
}

/* ─── DaData (резерв) ─────────────────────────────────────────────────────── */

async function fromDadata(inn: string, key: string): Promise<CompanyCheck> {
  let res: Response;
  try {
    res = await fetch("https://suggestions.dadata.ru/suggestions/api/4_1/rs/findById/party", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Token ${key}` },
      body: JSON.stringify({ query: inn, branch_type: "MAIN", count: 1 }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new CompanyCheckError("DaData не отвечает — попробуйте позже");
  }
  if (res.status === 401 || res.status === 403) throw new CompanyCheckError("DaData отклонила ключ — проверьте DADATA_API_KEY");
  if (res.status === 429) throw new CompanyCheckError("Дневной лимит DaData исчерпан");
  if (!res.ok) throw new CompanyCheckError(`DaData вернула ${res.status}`);

  const json = await res.json().catch(() => ({}));
  const hit = json?.suggestions?.[0];
  const checkedAt = new Date().toISOString();
  if (!hit?.data) {
    const c = empty(inn, "dadata", checkedAt);
    c.flags.push({ level: "bad", text: "ИНН не найден в ЕГРЮЛ/ЕГРИП" });
    return c;
  }
  const c = normalizeDadata(hit.data, inn, checkedAt);
  c.notes.push("Источник DaData (бесплатный тариф): без руководителей, учредителей, финансов и ФССП");
  return c;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function normalizeDadata(d: any, inn: string, checkedAt: string): CompanyCheck {
  const type: "LEGAL" | "INDIVIDUAL" = d.type === "INDIVIDUAL" ? "INDIVIDUAL" : "LEGAL";
  const fio = (f: any) => [f?.surname, f?.name, f?.patronymic].filter(Boolean).join(" ");

  const head: CompanyPerson | undefined =
    type === "INDIVIDUAL"
      ? { name: fio(d.fio) || d.name?.full || "", inn }
      : d.management?.name
        ? { name: d.management.name, post: d.management.post || undefined, disqualified: d.management.disqualified ? true : undefined }
        : undefined;

  const managers: CompanyPerson[] = (d.managers ?? []).map((m: any) => ({
    name: m.fio ? fio(m.fio) : m.name ?? "", post: m.post || undefined, inn: m.inn || undefined,
  })).filter((m: CompanyPerson) => m.name);

  const founders: CompanyFounder[] = (d.founders ?? []).map((f: any) => ({
    name: f.fio ? fio(f.fio) : f.name ?? "",
    inn: f.inn || undefined,
    type: f.type === "PHYSICAL" ? "PHYSICAL" : "LEGAL",
    share: f.share?.value != null ? (f.share.type === "PERCENT" ? `${f.share.value}%` : `${f.share.value} ₽`) : undefined,
  })).filter((f: CompanyFounder) => f.name);

  const okveds = (d.okveds ?? []).map((o: any) => ({ code: o.code, name: o.name || undefined }));
  const fin = d.finance;
  const date = (ms: any) => (typeof ms === "number" ? new Date(ms).toISOString() : undefined);

  return {
    ...empty(inn, "dadata", checkedAt), found: true, type,
    name: d.name?.short_with_opf || d.name?.full_with_opf || undefined,
    fullName: d.name?.full_with_opf || undefined,
    opf: d.opf?.short || undefined,
    ogrn: d.ogrn || undefined,
    kpp: d.kpp || undefined,
    registeredAt: date(d.state?.registration_date ?? d.ogrn_date),
    status: d.state?.status || undefined,
    liquidatedAt: date(d.state?.liquidation_date),
    actualityDate: date(d.state?.actuality_date),
    address: d.address?.unrestricted_value || d.address?.value || undefined,
    head, managers, founders,
    okved: d.okved ? { code: d.okved, name: okveds.find((o: any) => o.code === d.okved)?.name } : undefined,
    okveds,
    capital: num(d.capital?.value),
    employeeCount: num(d.employee_count),
    branchCount: num(d.branch_count),
    finance: fin ? {
      year: num(fin.year), taxSystem: fin.tax_system || undefined,
      income: num(fin.income), expense: num(fin.expense), revenue: num(fin.revenue),
      debt: num(fin.debt), penalty: num(fin.penalty),
    } : undefined,
    licenses: (d.licenses ?? []).map((l: any) => ({
      number: l.number || undefined, issuedAt: date(l.issue_date), validTo: date(l.valid_to),
      authority: l.issue_authority || undefined, activities: l.activities ?? [],
    })),
    phones: (d.phones ?? []).map((p: any) => p.value).filter(Boolean),
    emails: (d.emails ?? []).map((e: any) => e.value).filter(Boolean),
    citizenship: d.citizenship?.name?.short || undefined,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/* ─── Флаги ───────────────────────────────────────────────────────────────── */

const STATUS_LABEL: Record<string, string> = {
  ACTIVE: "действует", LIQUIDATING: "ликвидируется", LIQUIDATED: "ликвидирована",
  BANKRUPT: "банкротство", REORGANIZING: "реорганизация",
};
export const statusLabel = (s?: string) => (s ? STATUS_LABEL[s] ?? s : "—");

/** Название без ОПФ, кавычек и регистра — чтобы «ООО "Ромашка"» совпало с «ромашка» */
function bareName(s: string) {
  return s.toLowerCase().replace(/["«»'„“]/g, "").replace(/\b(ооо|ип|ао|пао|зао|оао|общество с ограниченной ответственностью|индивидуальный предприниматель)\b/g, "").replace(/\s+/g, " ").trim();
}
function tokens(s: string) {
  return bareName(s).split(" ").filter(t => t.length > 2);
}

function computeFlags(c: CompanyCheck, input: CompanyCheckInput): CompanyFlag[] {
  const flags: CompanyFlag[] = [];

  if (c.status && c.status !== "ACTIVE") flags.push({ level: "bad", text: `Статус в реестре: ${statusLabel(c.status)}` });
  if (c.risk.bankruptcy) flags.push({ level: "bad", text: "Есть записи в реестре банкротств (ЕФРСБ)" });
  if (c.risk.disqualified || c.head?.disqualified) flags.push({ level: "bad", text: "Руководитель дисквалифицирован" });
  if (c.risk.sanctions) flags.push({ level: "bad", text: "Под санкциями" });
  if (c.risk.illegalFinance) flags.push({ level: "bad", text: "В списке нелегальных финансовых организаций ЦБ" });
  if (c.risk.unfairSupplier) flags.push({ level: "bad", text: "В реестре недобросовестных поставщиков" });
  if (c.risk.unreliableAddress) flags.push({ level: "warn", text: "Адрес признан недостоверным" });
  if (c.risk.massAddress) flags.push({ level: "warn", text: "Адрес массовой регистрации" });
  if (c.risk.massHead) flags.push({ level: "warn", text: "Массовый руководитель" });
  if (c.risk.massFounder) flags.push({ level: "warn", text: "Массовый учредитель" });
  if (c.enforcements.rest) flags.push({ level: "warn", text: `ФССП: долг ${fmtMoney(c.enforcements.rest)} по ${c.enforcements.count} производствам` });
  if (c.legalCases.asDefendant > 0) flags.push({ level: "warn", text: `Ответчик в ${c.legalCases.asDefendant} из ${c.legalCases.count} арбитражных дел` });
  if (c.netProfit != null && c.netProfit < 0) flags.push({ level: "warn", text: `Убыток за ${c.finance?.year}: ${fmtMoney(c.netProfit)}` });

  // Тип лица в анкете против реестра. Самозанятого реестр не знает — не сверяем
  if (input.legalType === "ooo" && c.type === "INDIVIDUAL") flags.push({ level: "warn", text: "В анкете ООО, по ИНН — ИП" });
  if (input.legalType === "ip" && c.type === "LEGAL") flags.push({ level: "warn", text: "В анкете ИП, по ИНН — юрлицо" });

  // Название из анкеты против реестра — по совпадению значимых слов
  if (input.legalName && c.name) {
    const a = tokens(input.legalName), b = tokens(c.fullName ?? c.name);
    if (a.length && !a.some(t => b.includes(t))) flags.push({ level: "warn", text: `В анкете «${input.legalName}», в реестре «${c.name}»` });
  }

  // Человек из заявки против ИП / руководителя / учредителей
  const last = (input.lastName ?? "").trim().toLowerCase();
  if (last.length > 2) {
    const people = [c.head?.name, ...c.managers.map(m => m.name), ...c.founders.filter(f => f.type === "PHYSICAL").map(f => f.name)]
      .filter((n): n is string => Boolean(n)).map(n => n.toLowerCase());
    if (people.length && !people.some(n => n.includes(last))) {
      flags.push({ level: "warn", text: `Фамилия «${input.lastName}» не среди ${c.type === "INDIVIDUAL" ? "ИП" : "руководителей и учредителей"}: ${people.slice(0, 3).join(", ")}` });
    }
  }

  if (c.registeredAt && Date.now() - new Date(c.registeredAt).getTime() < 180 * 864e5) {
    flags.push({ level: "warn", text: "Зарегистрирована меньше полугода назад" });
  }
  if (c.finance?.debt) flags.push({ level: "warn", text: `Недоимка по налогам: ${fmtMoney(c.finance.debt)}` });
  if (c.type === "LEGAL" && c.finance && !c.finance.revenue && !c.finance.income) flags.push({ level: "warn", text: "Нулевая выручка в отчётности" });

  return flags;
}

export function fmtMoney(n?: number): string {
  if (n == null) return "—";
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${(n / 1e9).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} млрд ₽`;
  if (abs >= 1e6) return `${(n / 1e6).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} млн ₽`;
  if (abs >= 1e3) return `${(n / 1e3).toLocaleString("ru-RU", { maximumFractionDigits: 0 })} тыс ₽`;
  return `${n.toLocaleString("ru-RU")} ₽`;
}

export function parseCompanyCheck(raw: string | null | undefined): CompanyCheck | null {
  if (!raw) return null;
  try { return normalizeCompanyCheck(JSON.parse(raw)); } catch { return null; }
}

// В базе остаются выписки старых версий и неполные ответы реестров.
// Type assertion не проверяет JSON: недостающие items/activities ломали «Подробнее».
const textField = z.string().optional().catch(undefined);
const numberField = z.number().optional().catch(undefined);
const boolField = z.boolean().optional().catch(undefined);
const texts = z.array(z.string()).catch([]);
const person = z.object({ name: z.string(), post: textField, inn: textField, disqualified: boolField });
const activity = z.object({ code: z.string(), name: textField });
const companyCheckSchema = z.object({
  source: z.enum(["checko", "ofdata", "dadata"]),
  checkedAt: z.string(), inn: z.string(), found: z.boolean(),
  type: z.enum(["LEGAL", "INDIVIDUAL"]).optional().catch(undefined),
  name: textField, fullName: textField, opf: textField, ogrn: textField, kpp: textField,
  registeredAt: textField, ageYears: numberField, status: textField, liquidatedAt: textField,
  actualityDate: textField, address: textField,
  head: person.optional().catch(undefined),
  managers: z.array(person).catch([]),
  founders: z.array(z.object({
    name: z.string(), inn: textField, type: z.enum(["LEGAL", "PHYSICAL"]), share: textField,
  })).catch([]),
  okved: activity.optional().catch(undefined), okveds: z.array(activity).catch([]),
  capital: numberField, employeeCount: numberField, branchCount: numberField,
  finance: z.object({
    year: numberField, taxSystem: textField, income: numberField, expense: numberField,
    revenue: numberField, debt: numberField, penalty: numberField,
  }).optional().catch(undefined),
  licenses: z.array(z.object({
    number: textField, issuedAt: textField, validTo: textField, authority: textField, activities: texts,
  })).catch([]),
  phones: texts, emails: texts, citizenship: textField, smbCategory: textField, taxModes: texts,
  taxesPaid: numberField, taxesYear: numberField, netProfit: numberField, assets: numberField,
  revenueHistory: z.array(z.object({ year: z.number(), revenue: numberField, netProfit: numberField })).catch([]),
  enforcements: z.object({
    count: z.number().catch(0), total: numberField, rest: numberField,
    items: z.array(z.object({ number: textField, date: textField, subject: textField, sum: numberField, rest: numberField })).catch([]),
  }).catch({ count: 0, items: [] }),
  legalCases: z.object({
    count: z.number().catch(0), asDefendant: z.number().catch(0), totalClaims: numberField,
    items: z.array(z.object({ number: textField, date: textField, court: textField, role: textField, sum: numberField, url: textField })).catch([]),
  }).catch({ count: 0, asDefendant: 0, items: [] }),
  risk: z.object({
    massHead: boolField, massFounder: boolField, massAddress: boolField, unreliableAddress: boolField,
    unfairSupplier: boolField, bankruptcy: boolField, disqualified: boolField, illegalFinance: boolField, sanctions: boolField,
  }).catch({}),
  flags: z.array(z.object({ level: z.enum(["warn", "bad"]), text: z.string() })).catch([]),
  notes: texts,
});

/** Единая граница для сохранённого JSON и свежего ответа API перед отображением. */
export function normalizeCompanyCheck(value: unknown): CompanyCheck | null {
  const result = companyCheckSchema.safeParse(value);
  return result.success ? result.data : null;
}
