import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Run with .env and .env.local loaded; never print the API key.
const defaults = [
  { name: "СКБ Контур", website: "https://kontur.ru", expectedDomain: "kontur.ru" },
  { name: "Банк Точка", website: "https://tochka.com", expectedDomain: "tochka.com" },
  { name: "ООО Ромашка", ambiguous: true },
];

export function hostMatches(raw, expected) {
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/^www\./, "");
    const domain = expected.toLowerCase().replace(/^www\./, "");
    return host === domain || host.endsWith(`.${domain}`);
  } catch { return false; }
}

export function pageSignals(page, sample) {
  const text = [page.title, ...(page.excerpts ?? []), page.full_content].filter(Boolean).join("\n");
  return {
    url: page.url,
    title: page.title,
    characters: text.length,
    cyrillicCharacters: (text.match(/[А-Яа-яЁё]/g) ?? []).length,
    expectedDomain: sample.expectedDomain ? hostMatches(page.url, sample.expectedDomain) : null,
    // Only exact digit boundaries count. This is an observation, not entity verification.
    innMentioned: sample.inn ? new RegExp(`(?<!\\d)${sample.inn}(?!\\d)`).test(text) : null,
  };
}

export async function requestParallel(endpoint, body, apiKey, fetcher = fetch) {
  const started = Date.now();
  const response = await fetcher(`https://api.parallel.ai/v1/${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": apiKey },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45_000),
  });
  // Don't echo an upstream error body: it may contain credentials or request data.
  if (!response.ok) throw new Error(`Parallel ${endpoint}: HTTP ${response.status}`);
  const data = await response.json();
  if (!Array.isArray(data.results)) throw new Error(`Parallel ${endpoint}: некорректный ответ`);
  return { durationMs: Date.now() - started, data };
}

export async function runCase(sample, apiKey, fetcher = fetch) {
  const identity = [sample.name, sample.city, sample.inn && `ИНН ${sample.inn}`].filter(Boolean).join(", ");
  const objective = `Найти информацию на русском языке о компании ${identity}: официальный сайт, отрасль, продукты и услуги, публичные проекты, реквизиты. Различать одноимённые компании. Нужны исходные тексты и ссылки, а не предположения.`;
  const search = await requestParallel("search", {
    objective,
    search_queries: [
      `${sample.name} ${sample.city ?? ""} официальный сайт`.trim(),
      sample.inn ? `${sample.name} ИНН ${sample.inn}` : `${sample.name} продукты услуги о компании`,
    ],
    mode: "advanced",
    max_chars_total: 12000,
  }, apiKey, fetcher);
  // Known site independently checks extraction; the top results check Search → Extract.
  const urls = [...new Set([sample.website, ...search.data.results.slice(0, 3).map(p => p.url)].filter(Boolean))];
  const extract = urls.length ? await requestParallel("extract", {
    objective, urls, max_chars_total: 18000, session_id: search.data.session_id,
  }, apiKey, fetcher) : null;
  const searchSignals = search.data.results.map(p => pageSignals(p, sample));
  const extractSignals = (extract?.data.results ?? []).map(p => pageSignals(p, sample));
  return {
    sample, search, extract,
    observations: {
      officialSiteFound: sample.expectedDomain ? searchSignals.some(p => p.expectedDomain) : null,
      russianTextExtracted: extractSignals.some(p => p.cyrillicCharacters >= 100),
      officialRussianTextExtracted: sample.expectedDomain
        ? extractSignals.some(p => p.expectedDomain && p.cyrillicCharacters >= 100) : null,
      innMentioned: sample.inn ? [...searchSignals, ...extractSignals].some(p => p.innMentioned) : null,
      extractionErrors: extract?.data.errors ?? [],
      identityReviewRequired: true,
      searchSignals, extractSignals,
    },
  };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help")) {
    console.log("node --env-file-if-exists=.env --env-file-if-exists=.env.local scripts/parallel-ru-check.mjs [--cases=cases.json] [--out=/tmp/parallel-ru]");
    return;
  }
  const apiKey = process.env.PARALLEL_API_KEY?.trim();
  if (!apiKey) throw new Error("Добавьте PARALLEL_API_KEY в .env.local. Реальный тест ещё не выполнен.");
  const casesFile = args.find(a => a.startsWith("--cases="))?.slice(8);
  const samples = casesFile ? JSON.parse(await readFile(casesFile, "utf8")) : defaults;
  if (!Array.isArray(samples) || !samples.length || samples.length > 10) throw new Error("Нужны 1–10 тестовых компаний.");
  for (const sample of samples) {
    if (typeof sample.name !== "string" || !sample.name.trim()) throw new Error("У каждой компании нужно name.");
    if (sample.inn && !/^\d{10}$|^\d{12}$/.test(sample.inn)) throw new Error("ИНН — строка из 10 или 12 цифр.");
    for (const key of ["city", "expectedDomain"]) {
      if (sample[key] !== undefined && typeof sample[key] !== "string") throw new Error(`${key} — строка.`);
    }
    if (sample.website && !/^https?:\/\//.test(sample.website)) throw new Error("website — URL с http(s).");
  }
  const directory = resolve(args.find(a => a.startsWith("--out="))?.slice(6) ?? `/tmp/wbsurf-parallel-ru-${Date.now()}`);
  await mkdir(directory, { recursive: true });
  const report = { checkedAt: new Date().toISOString(), cases: [] };
  for (const sample of samples) {
    console.log(`Проверка: ${sample.name}`);
    try {
      const result = await runCase(sample, apiKey);
      report.cases.push(result);
      console.log(JSON.stringify(result.observations, null, 2));
    } catch (error) {
      // Network error messages are deliberately not persisted.
      const message = error instanceof Error && /^Parallel /.test(error.message) ? error.message : "Запрос не выполнен (сеть или таймаут)";
      report.cases.push({ sample, error: message });
      console.log(message);
    }
    await writeFile(resolve(directory, "report.json"), JSON.stringify(report, null, 2), { mode: 0o600 });
  }
  console.log(`Отчёт с исходными ответами: ${directory}/report.json`);
  console.log("Флаги показывают доступность текста. Совпадение компании и точность фактов проверяются вручную; карточки CRM не менялись.");
  if (report.cases.some(c => c.error || !c.observations.russianTextExtracted || (c.sample.expectedDomain && (!c.observations.officialSiteFound || !c.observations.officialRussianTextExtracted)))) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
