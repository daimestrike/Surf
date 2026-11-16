/**
 * Поиск резидентов по свободному запросу: «кто у нас в логистике?»,
 * «нужен человек с опытом выхода на маркетплейсы».
 *
 * Модель видит только открытые поля анкет — те же, что и в текстах знакомств
 * Квантум Кофе (сфера, описание бизнеса, «о себе», текущий запрос). Внутренние
 * пометки менеджера ей не передаются вовсе. Модель возвращает только id и
 * одну фразу «почему подходит»; сами карточки собираются из базы, чтобы в
 * ответе резиденту не оказалось ничего выдуманного.
 *
 * Контакты не выдаём: знакомство идёт через менеджера, как и в кофе.
 */

import { prisma } from "./prisma";
import { askAI } from "./ai";

export interface FoundResident {
  id: string;
  name: string;
  bizField: string;
  bizDescription: string;
  about: string;
  /** Почему подходит под запрос — одна фраза от модели */
  why: string;
}

export interface SearchResult {
  found: FoundResident[];
  /** Сколько анкет модель просматривала */
  scanned: number;
}

const S = (v: string | null | undefined) => (v ?? "").trim();
const MAX_RESULTS = 5;
const QUERY_MAX = 300;

/*
 * Поиск по словам — подстраховка модели. Короткие запросы («ИИ», «SMM», «1С»)
 * модель часто не связывает с анкетой, где написано «нейросети» или
 * «искусственный интеллект». Поэтому аббревиатуры раскрываем, ищем слова в
 * анкетах сами и добавляем найденное к ответу модели.
 */

/** Аббревиатуры и короткие слова → как это пишут в анкетах. Основы слов, без окончаний */
const SYNONYMS: string[][] = [
  ["ии", "ai", "искусственн интеллект", "нейросет", "нейронн", "gpt", "chatgpt", "llm", "машинн обучен", "machine learning", "ml", "чат-бот", "чатбот", "генеративн"],
  ["ит", "it", "айти", "программ", "разработк", "софт", "digital", "диджитал", "веб", "web"],
  ["смм", "smm", "соцсет", "социальн сет", "таргет", "контент"],
  ["сео", "seo", "продвижен сайт", "поисков продвижен"],
  ["1с", "1c", "один эс"],
  ["crm", "срм", "амо", "amocrm", "битрикс"],
  ["hr", "эйчар", "кадр", "персонал", "рекрут", "подбор персонал"],
  ["вэд", "внешнеэкономическ", "импорт", "экспорт", "таможн"],
  ["мп", "маркетплейс", "wildberries", "вайлдберриз", "wb", "озон", "ozon", "яндекс маркет"],
  ["ип", "индивидуальн предпринимател"],
  ["пр", "pr", "пиар", "сми", "публичн"],
  ["бух", "бухгалтер", "бухучет", "учет", "отчетност"],
  ["юр", "юрист", "юридическ", "право", "адвокат"],
  ["b2b", "б2б"],
  ["b2c", "б2с"],
  ["3d", "3д"],
  ["ux", "ui", "дизайн интерфейс"],
];

const norm = (t: string) => t.toLowerCase().replace(/ё/g, "е");
const WORD = /[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu;

/** Слово → основа: у длинных русских слов отрезаем окончание, чтобы «логистикой» нашло «логистика» */
function stem(w: string): string {
  if (w.length <= 4 || /[a-z0-9]/.test(w)) return w;
  return w.replace(/(иями|ями|ами|ого|его|ому|ему|ыми|ими|ой|ей|ий|ый|ая|яя|ое|ее|ые|ие|ов|ев|ам|ям|ах|ях|ом|ем|ью|ия|ие|ию|ии|а|я|о|е|ы|и|у|ю|ь)$/u, "");
}

/** Служебные слова запроса — по ним не ищем */
const STOP = new Set(["кто", "кого", "кому", "у", "в", "во", "на", "по", "с", "со", "и", "или", "для", "про", "нужен", "нужна", "нужно", "нужны", "ищу", "есть", "человек", "люди", "резидент", "резиденты", "занимается", "занимаются", "с опытом", "опыт", "опытом", "который", "которые", "кто-то", "кто-нибудь", "нас", "меня", "мне", "хочу", "найти", "помочь", "может", "могут", "бизнес"]);

/** Из запроса — набор вариантов для поиска: каждое значимое слово и его синонимы */
export function queryTerms(query: string): string[][] {
  const words = (norm(query).match(WORD) ?? []).filter(w => !STOP.has(w));
  return words.map(w => {
    const group = SYNONYMS.find(g => g.some(s => s === w || (w.length > 4 && stem(w) === s)));
    const variants = new Set<string>([stem(w), ...(group ?? [])]);
    return [...variants].filter(Boolean);
  });
}

/** Есть ли вариант в тексте: короткие — только целым словом («ии» не должно находиться в «линии»), длинные — по началу слова */
function hasTerm(text: string, term: string): boolean {
  const parts = term.split(" ");
  const words = text.match(WORD) ?? [];
  const hit = (w: string, p: string) => (p.length <= 3 ? w === p || w.split("-").includes(p) : w.startsWith(p));
  if (parts.length === 1) return words.some(w => hit(w, term));
  // Фраза — слова подряд
  for (let i = 0; i + parts.length <= words.length; i++) if (parts.every((p, j) => hit(words[i + j], p))) return true;
  return false;
}

interface Profile { name: string; bizField: string; bizDescription: string; about: string; interest: string }

/** Совпадение анкеты со словами запроса: очки и фраза «почему» — откуда совпадение */
export function keywordMatch(u: Profile, terms: string[][]): { score: number; why: string } | null {
  if (terms.length === 0) return null;
  const fields: Array<[string, string, number]> = [
    ["Сфера", u.bizField, 3], ["Бизнес", u.bizDescription, 2], ["О себе", u.about, 1.5], ["Ищет", u.interest, 1], ["Имя", u.name, 2],
  ];
  let score = 0, matched = 0, why = "";
  for (const variants of terms) {
    let best = 0;
    for (const [label, value, weight] of fields) {
      if (!value) continue;
      const text = norm(value);
      const v = variants.find(t => hasTerm(text, t));
      if (v && weight > best) {
        best = weight;
        if (!why || label === "Сфера") why = `${label}: ${snippet(value, text, v)}`;
      }
    }
    if (best) { score += best; matched++; }
  }
  // Длинный запрос — хотя бы половина слов должна совпасть, иначе это шум
  if (!matched || matched < Math.ceil(terms.length / 2)) return null;
  return { score, why };
}

/** Кусок анкеты вокруг найденного слова */
function snippet(value: string, text: string, term: string): string {
  const first = term.split(" ")[0];
  const at = Math.max(0, text.search(new RegExp(`(^|[^\\p{L}\\p{N}])${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u")));
  const start = Math.max(0, at - 30);
  let piece = value.replace(/\s+/g, " ").slice(start, start + 100);
  // Не начинаем с обрывка слова
  if (start > 0 && piece.includes(" ")) piece = piece.slice(piece.indexOf(" ") + 1);
  piece = piece.trim();
  return (start > 0 ? "…" : "") + piece + (start + 100 < value.length ? "…" : "");
}

const PROMPT = `Ты — помощник бизнес-клуба «Квантум». Резидент ищет, к кому из других резидентов обратиться. Ниже — открытые анкеты резидентов и запрос.

Выбери до ${MAX_RESULTS} человек, которые действительно подходят под запрос: по сфере, опыту, описанию бизнеса или тому, что человек сам ищет (взаимный интерес — плюс). Если подходящих нет — верни пустой список, не подбирай наугад.

Для каждого напиши одну короткую фразу (до 100 символов), почему он подходит, опираясь только на текст анкеты. Ничего не выдумывай.

Верни СТРОГО JSON: {"matches": [{"id": "...", "why": "..."}]}. Первым — самый подходящий.`;

/** Резиденты, чьи анкеты можно показывать другим: активные, не персонал, не сам спрашивающий */
async function searchable(excludeUserId: string) {
  const users = await prisma.user.findMany({
    where: {
      id: { not: excludeUserId },
      status: "active", isStaff: false, isDuplicate: false, stage: { not: "left" },
      OR: [{ bizField: { not: null } }, { bizDescription: { not: null } }, { about: { not: null } }],
    },
    select: { id: true, firstName: true, lastName: true, bizField: true, bizDescription: true, about: true, networkingProfile: { select: { interest: true } } },
  });
  return users
    .map(u => ({
      id: u.id,
      name: `${u.firstName}${u.lastName ? " " + u.lastName : ""}`,
      bizField: S(u.bizField), bizDescription: S(u.bizDescription), about: S(u.about),
      interest: S(u.networkingProfile?.interest),
    }))
    // Пустая анкета — искать по ней нечего
    .filter(u => u.bizField || u.bizDescription || u.about);
}

export async function searchResidents(query: string, askerUserId: string): Promise<SearchResult> {
  const q = query.replace(/\s+/g, " ").trim().slice(0, QUERY_MAX);
  const pool = await searchable(askerUserId);
  if (!q || pool.length === 0) return { found: [], scanned: pool.length };

  const terms = queryTerms(q);
  const byWords = pool
    .map((u, i) => ({ i, m: keywordMatch(u, terms) }))
    .filter((x): x is { i: number; m: { score: number; why: string } } => x.m !== null)
    .sort((a, b) => b.m.score - a.m.score);
  // Модели подсказываем, что значат короткие слова запроса
  const hints = terms.filter(v => v.length > 1).map(v => v.slice(0, 6).join(", "));

  // id заменяем на порядковые номера: короче для модели и не даёт ей вернуть чужой id
  const listing = pool.map((u, i) =>
    [`#${i + 1} ${u.name}`, u.bizField && `Сфера: ${u.bizField}`, u.bizDescription && `Бизнес: ${u.bizDescription}`,
      u.about && `О себе: ${u.about}`, u.interest && `Ищет: ${u.interest}`].filter(Boolean).join("\n")
  ).join("\n\n");

  let raw = "";
  try {
    raw = await askAI(
      [{ role: "system", content: PROMPT }, { role: "user", content: `АНКЕТЫ:\n\n${listing}\n\nЗАПРОС: ${q}${hints.length ? `\n(близкие по смыслу слова: ${hints.join("; ")})` : ""}` }],
      true
    );
  } catch (e) {
    // Модель недоступна — отдаём то, что нашли по словам
    if (byWords.length === 0) throw e;
    console.error("[find] модель не ответила, ищем по словам:", (e as Error).message);
  }

  let matches: Array<{ id: unknown; why: unknown }> = [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.matches)) matches = parsed.matches;
  } catch { /* модель вернула не JSON — считаем, что ничего не нашла */ }

  const seen = new Set<string>();
  const found: FoundResident[] = [];
  for (const m of matches) {
    const n = parseInt(String(m.id).replace(/^#/, ""), 10);
    const u = pool[n - 1];
    if (!u || seen.has(u.id)) continue;
    seen.add(u.id);
    found.push({ id: u.id, name: u.name, bizField: u.bizField, bizDescription: u.bizDescription, about: u.about, why: S(String(m.why ?? "")).slice(0, 160) });
    if (found.length >= MAX_RESULTS) break;
  }
  // Совпадения по словам — следом за выбором модели
  for (const { i, m } of byWords) {
    if (found.length >= MAX_RESULTS) break;
    const u = pool[i];
    if (seen.has(u.id)) continue;
    seen.add(u.id);
    found.push({ id: u.id, name: u.name, bizField: u.bizField, bizDescription: u.bizDescription, about: u.about, why: m.why.slice(0, 160) });
  }
  return { found, scanned: pool.length };
}
