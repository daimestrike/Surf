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

  // id заменяем на порядковые номера: короче для модели и не даёт ей вернуть чужой id
  const listing = pool.map((u, i) =>
    [`#${i + 1} ${u.name}`, u.bizField && `Сфера: ${u.bizField}`, u.bizDescription && `Бизнес: ${u.bizDescription}`,
      u.about && `О себе: ${u.about}`, u.interest && `Ищет: ${u.interest}`].filter(Boolean).join("\n")
  ).join("\n\n");

  const raw = await askAI(
    [{ role: "system", content: PROMPT }, { role: "user", content: `АНКЕТЫ:\n\n${listing}\n\nЗАПРОС: ${q}` }],
    true
  );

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
  return { found, scanned: pool.length };
}
