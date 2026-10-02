export interface WebSource {
  url: string;
  title: string;
  excerpts: string[];
}

export function publicWebUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
        !host.includes('.') || host.endsWith('.local') || host.endsWith('.localhost') ||
        /^[\d.]+$/.test(host) || host.includes(':')) return null;
    return url.href;
  } catch { return null; }
}

async function call(endpoint: string, body: object): Promise<{ results: WebSource[]; session_id?: string; errors?: unknown[] }> {
  const key = process.env.PARALLEL_API_KEY?.trim();
  if (!key) throw new Error('Поиск пока не настроен: нужен PARALLEL_API_KEY');
  const response = await fetch(`https://api.parallel.ai/v1/${endpoint}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': key },
    body: JSON.stringify(body), signal: AbortSignal.timeout(45_000), cache: 'no-store',
  });
  if (!response.ok) throw new Error(`Сервис поиска вернул ${response.status}. Попробуйте позже.`);
  const json = await response.json();
  if (!Array.isArray(json.results)) throw new Error('Сервис поиска вернул некорректный ответ');
  return json;
}

export async function findBusinessSources(input: { name: string; inn?: string; website?: string }) {
  const objective = `Найти русскоязычные страницы о компании «${input.name}»${input.inn ? `, ИНН ${input.inn}` : ''}: описание бизнеса, отрасль, продукты и услуги. Предпочитать официальный сайт. Различать одноимённые компании.`;
  const search = await call('search', {
    objective, mode: 'advanced', max_chars_total: 10000,
    search_queries: [`${input.name} официальный сайт`, input.inn ? `${input.name} ИНН ${input.inn}` : `${input.name} продукты услуги`],
  });
  const candidates = search.results.filter(p => typeof p.url === 'string' && publicWebUrl(p.url));
  // A supplied site limits extraction to that domain: don't mix namesakes into a draft.
  const website = input.website ? publicWebUrl(input.website) : null;
  const host = website ? new URL(website).hostname.replace(/^www\./, '') : null;
  const matching = host ? candidates.filter(p => {
    const candidateHost = new URL(p.url).hostname.replace(/^www\./, '');
    return candidateHost === host || candidateHost.endsWith(`.${host}`);
  }) : candidates;
  const urls = [...new Set([website, ...matching.map(p => p.url)].filter((v): v is string => !!v))].slice(0, 3);
  if (!urls.length) return { sources: [], warnings: ['Подходящие страницы не найдены. Укажите официальный сайт.'] };
  const extracted = await call('extract', { urls, objective, session_id: search.session_id, max_chars_total: 15000 });
  const sources = extracted.results.flatMap(p => {
    if (typeof p.url !== 'string' || !publicWebUrl(p.url)) return [];
    const excerpts = Array.isArray(p.excerpts) ? p.excerpts.filter((e): e is string => typeof e === 'string').map(e => e.slice(0, 7000)) : [];
    if (excerpts.join('').length < 100 || !/[А-Яа-яЁё]/.test(excerpts.join(''))) return [];
    return [{ url: p.url, title: typeof p.title === 'string' ? p.title : p.url, excerpts }];
  });
  return { sources, warnings: extracted.errors?.length ? ['Часть страниц не удалось прочитать.'] : [] };
}
