import { prisma } from "./prisma";
import { askAI } from "./ai";

/**
 * Умный подбор пар для Квантум Кофе.
 *
 * Раньше менеджер сводил людей вручную, глядя в таблицу. Здесь пары предлагает
 * модель, опираясь на анкеты резидентов и на то, что человек ищет прямо сейчас.
 *
 * Устройство намеренно двухшаговое:
 *
 *  1. Подбор — модель видит анкеты целиком, включая внутренние пометки о
 *     резидентах («возможный партнёр по коворкингу»). Её объяснение видит
 *     только менеджер.
 *  2. Тексты знакомств — отдельный запрос, которому внутренние пометки не
 *     передаются вовсе. Так они не попадут резидентам даже если модель
 *     нарушит инструкцию: их просто нет в её контексте.
 *
 * Отправляется знакомство только после подтверждения менеджера — свести не тех
 * людей нельзя отозвать.
 */

/** Часть анкеты, которую можно показывать другим резидентам */
export interface PublicProfile {
  id: string;
  name: string;
  bizField: string;
  bizDescription: string;
  about: string;
  interest: string;
  mmGroup: string;
}

/** Анкета целиком — для подбора и для менеджера */
export interface FullProfile extends PublicProfile {
  /** Из визитки в приложении: компания и должность, чем может помочь */
  card?: { company: string; position: string; canHelp: string };
  internalNote: string;
}

const S = (v: string | null | undefined) => (v ?? "").trim();

const DEFAULT_PROMPT = `Ты подбираешь пары резидентов бизнес-клуба «Квантум» для встречи за кофе.

Хорошая пара — это та, где людям есть о чём говорить по делу: смежные или дополняющие друг друга сферы, совпадение того, что один ищет, с тем, что другой умеет, общий масштаб бизнеса или похожий управленческий опыт.

Плохая пара — просто «оба предприниматели». Если человеку не с кем составить осмысленную пару, лучше оставить его без пары, чем свести наугад.

Резиденты из одной группы мастермайнда и так видятся каждую неделю — по возможности своди людей из разных групп. Свести из одной можно, но только если польза очевидна: тогда объясни её в reason.`;

/**
 * Кого можно ставить в пару.
 *
 * Занятыми считаем только тех, чья пара ждёт решения менеджера: предлагать
 * человека дважды в одном разборе нельзя. После отправленного знакомства он
 * сразу возвращается в подбор — простоя между встречами нет. От повторов
 * защищает память о парах: одних и тех же людей второй раз не сведём.
 */
export async function candidates(): Promise<FullProfile[]> {
  const profiles = await prisma.networkingProfile.findMany({
    where: { wantsMatch: true },
    include: { user: true },
  });

  const busy = await prisma.coffeeMatch.findMany({
    where: { status: "proposed" },
    select: { aUserId: true, bUserId: true },
  });
  const taken = new Set(busy.flatMap(m => [m.aUserId, m.bUserId]));

  // Визитки из приложения дополняют анкету: модель видит компанию и чем человек полезен
  const cards = new Map((await prisma.memberCard.findMany({
    where: { userId: { in: profiles.map(p => p.userId) } },
    select: { userId: true, company: true, position: true, canHelp: true },
  })).map(c => [c.userId, c]));

  return profiles
    // Сотрудники клуба сидят в том же боте, но кофе — знакомства резидентов
    // между собой, и сводить их с персоналом клуба незачем
    .filter(p => p.user.status === "active" && !p.user.isStaff && p.user.telegramId && !taken.has(p.userId))
    .map(p => ({
      card: cards.get(p.userId),
      id: p.userId,
      name: `${p.user.firstName}${p.user.lastName ? " " + p.user.lastName : ""}`,
      bizField: S(p.user.bizField),
      bizDescription: S(p.user.bizDescription),
      about: S(p.user.about),
      interest: S(p.interest),
      mmGroup: S(p.user.mmGroup),
      internalNote: S(p.user.internalNote),
    }));
}

/** Ключ пары, не зависящий от порядка: A+B и B+A — одно и то же */
const pairKey = (a: string, b: string) => [a, b].sort().join("|");

export type ManualResult =
  | { ok: true; id: string; aName: string; bName: string; note: string }
  | { ok: false; error: string };

/**
 * Пара, собранная менеджером вручную.
 *
 * Менеджер знает людей лучше любой модели, поэтому кроме автоподбора он может
 * свести двоих сам. Тексты знакомства всё равно готовит модель — по открытым
 * полям анкет, как и в автоподборе, — а менеджер правит их перед отправкой.
 */
export async function proposeManual(
  aUserId: string,
  bUserId: string,
  reason: string,
  /** Пару фиксируют задним числом — люди уже знакомы, тексты знакомства не нужны */
  opts: { alreadyMet?: boolean } = {}
): Promise<ManualResult> {
  if (aUserId === bUserId) return { ok: false, error: "Нельзя составить пару из одного человека" };

  const [a, b] = await Promise.all([
    prisma.user.findUnique({ where: { id: aUserId }, include: { networkingProfile: true } }),
    prisma.user.findUnique({ where: { id: bUserId }, include: { networkingProfile: true } }),
  ]);
  if (!a || !b) return { ok: false, error: "Резидент не найден" };

  type Row = NonNullable<typeof a>;
  const name = (u: Row) => `${u.firstName}${u.lastName ? " " + u.lastName : ""}`;

  // Отсутствие Telegram ID паре не мешает: бот напишет тому, кто в боте есть,
  // а второму знакомство передаст менеджер — текст готовится так же
  for (const u of [a, b]) {
    if (u.status !== "active") return { ok: false, error: `${name(u)} заблокирован` };
  }

  // Кто-то из двоих уже занят другой парой — вторую заводить нельзя, иначе
  // человек получит два знакомства подряд
  const active = await prisma.coffeeMatch.findFirst({
    where: {
      status: { in: ["proposed", "introduced"] },
      OR: [
        { aUserId: { in: [aUserId, bUserId] } },
        { bUserId: { in: [aUserId, bUserId] } },
      ],
    },
    include: { a: true, b: true },
  });
  if (active) {
    const who = `${active.a.firstName} и ${active.b.firstName}`;
    return {
      ok: false,
      error: active.status === "proposed"
        ? `Пара ${who} уже ждёт вашего решения — сначала закройте её`
        : `Пара ${who} уже познакомлена, но встреча ещё не отмечена как прошедшая`,
    };
  }

  const bot = await prisma.bot.findFirst({ where: { isPrimary: true } });
  const toProfile = (u: Row): PublicProfile => ({
    id: u.id, name: name(u), bizField: S(u.bizField), bizDescription: S(u.bizDescription),
    about: S(u.about), interest: S(u.networkingProfile?.interest), mmGroup: S(u.mmGroup),
  });

  // Знакомство уже состоялось — ждать модель незачем, тексты никому не уйдут
  const intros = opts.alreadyMet
    ? { introA: "", introB: "" }
    : await buildIntros(toProfile(a), toProfile(b), bot?.aiModel ?? "");
  const match = await prisma.coffeeMatch.create({
    data: {
      aUserId, bUserId,
      reason: reason.trim() || (opts.alreadyMet ? "Знакомство без бота — отметил менеджер." : "Пару составил менеджер вручную."),
      introA: intros.introA, introB: intros.introB,
      ...(opts.alreadyMet ? { status: "introduced", introducedAt: new Date() } : {}),
    },
  });

  if (opts.alreadyMet) {
    // Пара закрыта сразу: оба снова свободны для следующего подбора
    await prisma.networkingProfile.updateMany({ where: { userId: { in: [aUserId, bUserId] } }, data: { matchedWith: null } });
    return { ok: true, id: match.id, aName: name(a), bName: name(b), note: "Отмечено без оповещения — людям ничего не ушло." };
  }

  const outside = [a, b].filter(u => !u.networkingProfile?.wantsMatch).map(name);
  const offline = [a, b].filter(u => !u.telegramId).map(name);
  const notes = [
    outside.length
      ? `${outside.join(" и ")} ${outside.length > 1 ? "не записывались" : "не записывался"} в Квантум Кофе — проверьте тексты перед отправкой.`
      : "",
    offline.length
      ? `${offline.join(" и ")} ${offline.length > 1 ? "не заходили" : "не заходил"} в бота — знакомство придётся передать вручную, текст будет в карточке пары.`
      : "",
  ].filter(Boolean);
  return { ok: true, id: match.id, aName: name(a), bName: name(b), note: notes.join(" ") };
}

/**
 * Пары, которые уже были: отклонённые менеджером и те, кого уже знакомили.
 * Без этой памяти отклонённая пара собиралась заново при следующем подборе,
 * а одних и тех же людей можно было свести повторно.
 */
async function knownPairs(): Promise<Set<string>> {
  const all = await prisma.coffeeMatch.findMany({ select: { aUserId: true, bUserId: true } });
  return new Set(all.map(m => pairKey(m.aUserId, m.bUserId)));
}

/**
 * Оценённые пары как примеры для модели.
 *
 * Без этого оценка менеджера была бы просто числом в базе: подбор от неё никак
 * не менялся бы. Показываем удачные и неудачные пары — на них модель видит,
 * что в этом клубе считается хорошим сочетанием.
 */
async function ratedExamples(): Promise<string> {
  const rated = await prisma.coffeeMatch.findMany({
    where: { rating: { not: null } },
    include: { a: true, b: true },
    orderBy: { updatedAt: "desc" },
    take: 20,
  });
  if (rated.length === 0) return "";

  const line = (m: (typeof rated)[number]) => {
    const who = `${m.a.firstName} ${m.a.lastName ?? ""} (${S(m.a.bizField) || "без анкеты"}) + ` +
                `${m.b.firstName} ${m.b.lastName ?? ""} (${S(m.b.bizField) || "без анкеты"})`;
    return `- ${who} — оценка ${m.rating}/5${m.ratingNote ? `: ${m.ratingNote}` : ""}`;
  };

  const good = rated.filter(m => (m.rating ?? 0) >= 4);
  const bad = rated.filter(m => (m.rating ?? 0) <= 2);

  return [
    good.length ? `УДАЧНЫЕ ПАРЫ ПРОШЛЫХ ПОДБОРОВ (ориентируйся на них):\n${good.map(line).join("\n")}` : "",
    bad.length ? `НЕУДАЧНЫЕ ПАРЫ (так сводить не надо):\n${bad.map(line).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
}

/** Анкета в текст для модели. Внутреннюю пометку добавляем только при подборе */
function render(p: FullProfile, withInternal: boolean): string {
  const lines = [`[ID: ${p.id}] ${p.name}`];
  if (p.bizField) lines.push(`  Направление: ${p.bizField}`);
  if (p.bizDescription) lines.push(`  Бизнес: ${p.bizDescription}`);
  if (p.about) lines.push(`  О резиденте: ${p.about}`);
  if (p.interest) lines.push(`  Ищет сейчас: ${p.interest}`);
  const work = [p.card?.position, p.card?.company].filter(Boolean).join(", ");
  if (work) lines.push(`  Должность и компания: ${work}`);
  if (p.card?.canHelp) lines.push(`  Может помочь: ${p.card.canHelp}`);
  if (withInternal && p.mmGroup) lines.push(`  Группа мастермайнда: ${p.mmGroup}`);
  if (withInternal && p.internalNote) lines.push(`  Пометка клуба (не показывать резидентам): ${p.internalNote}`);
  return lines.join("\n");
}

interface RawPair { a: string; b: string; reason: string }

function parsePairs(raw: string): RawPair[] {
  const attempt = (s: string): RawPair[] | null => {
    try {
      const parsed = JSON.parse(s);
      const list = Array.isArray(parsed) ? parsed : parsed?.pairs;
      if (!Array.isArray(list)) return null;
      return list
        .filter((p: RawPair) => typeof p?.a === "string" && typeof p?.b === "string" && p.a !== p.b)
        .map((p: RawPair) => ({ a: p.a, b: p.b, reason: String(p.reason ?? "").trim() }));
    } catch { return null; }
  };
  return attempt(raw)
    ?? attempt(raw.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1] ?? "")
    ?? attempt(raw.match(/[[{][\s\S]*[\]}]/)?.[0] ?? "")
    ?? [];
}

/**
 * Тексты знакомства для обоих. Внутренние пометки сюда не передаются —
 * в контексте этого запроса их нет.
 */
async function buildIntros(
  a: PublicProfile, b: PublicProfile, model: string
): Promise<{ introA: string; introB: string }> {
  const prompt =
    `Ты пишешь два коротких сообщения-знакомства для резидентов бизнес-клуба «Квантум», которых свели на встречу за кофе.\n\n` +
    `РЕЗИДЕНТ A:\n${render({ ...a, internalNote: "" }, false)}\n\n` +
    `РЕЗИДЕНТ B:\n${render({ ...b, internalNote: "" }, false)}\n\n` +
    `Верни строго JSON: {"introA": "текст для A про B", "introB": "текст для B про A"}\n\n` +
    `Требования к каждому тексту:\n` +
    `- 2-3 предложения, на русском, на «вы»\n` +
    `- расскажи, чем занимается собеседник и почему встреча может быть полезна именно этой паре\n` +
    `- пиши только то, что есть в анкетах выше; ничего не придумывай\n` +
    `- без приветствия и без подписи — их добавит бот\n` +
    `- без разметки: ни звёздочек, ни решёток`;

  const raw = await askAI([{ role: "user", content: prompt }], true, model);
  try {
    const parsed = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? raw);
    return {
      introA: String(parsed.introA ?? "").trim(),
      introB: String(parsed.introB ?? "").trim(),
    };
  } catch {
    // Модель не вернула JSON — знакомство всё равно можно отправить,
    // менеджер увидит пустой текст и допишет сам
    return { introA: "", introB: "" };
  }
}

export interface ProposeResult {
  considered: number;
  created: number;
  pairs: Array<{ id: string; aName: string; bName: string; reason: string }>;
  note: string;
}

/**
 * Просит модель разбить участников на пары и складывает предложения в базу.
 * Ограничение по одному человеку: в пару он попадает только один раз за подбор.
 */
export async function proposeMatches(opts: { onlyUserId?: string } = {}): Promise<ProposeResult> {
  const bot = await prisma.bot.findFirst({ where: { isPrimary: true } });
  const model = bot?.aiModel || undefined;
  const extra = S(bot?.coffeePrompt);

  const people = await candidates();
  if (people.length < 2) {
    return { considered: people.length, created: 0, pairs: [], note: "Для подбора нужно хотя бы двое свободных участников." };
  }

  // Подбор для одного человека: он должен попасть в пару обязательно
  const focus = opts.onlyUserId ? people.find(p => p.id === opts.onlyUserId) : null;
  if (opts.onlyUserId && !focus) {
    return { considered: people.length, created: 0, pairs: [], note: "Резидент уже в паре или не участвует в нетворкинге." };
  }

  const task = focus
    ? `Подбери пару для резидента [ID: ${focus.id}] ${focus.name} среди остальных. Верни ровно одну пару или пустой массив, если достойной пары нет.`
    : `Разбей резидентов на пары. Каждый может войти не более чем в одну пару. Кого свести не с кем — не включай.`;

  // Пары, которые уже были, показываем модели явно — иначе она предлагает их
  // снова, а мы молча отбрасываем и подбор уходит вхолостую
  const seenNow = await knownPairs();
  const examples = await ratedExamples();
  const forbidden = people
    .flatMap((a, i) => people.slice(i + 1).map(b => ({ a, b })))
    .filter(({ a, b }) => seenNow.has(pairKey(a.id, b.id)))
    .map(({ a, b }) => `- ${a.name} и ${b.name}`);

  const prompt =
    `${extra || DEFAULT_PROMPT}\n\n` +
    `УЧАСТНИКИ:\n${people.map(p => render(p, true)).join("\n\n")}\n\n` +
    (examples ? `${examples}\n\n` : "") +
    (forbidden.length ? `ЭТИ ПАРЫ УЖЕ БЫЛИ, НЕ ПРЕДЛАГАЙ ИХ СНОВА:\n${forbidden.join("\n")}\n\n` : "") +
    `${task}\n\n` +
    `Верни строго JSON без пояснений:\n` +
    `{"pairs": [{"a": "ID первого", "b": "ID второго", "reason": "1-2 предложения, чем эта пара полезна друг другу"}]}\n\n` +
    `«reason» читает менеджер клуба — там можно опираться и на пометки клуба.`;

  const raw = await askAI([{ role: "user", content: prompt }], true, model);
  const byId = new Map(people.map(p => [p.id, p]));
  const used = new Set<string>();
  const seen = await knownPairs();
  const created: ProposeResult["pairs"] = [];
  let repeats = 0;

  for (const pair of parsePairs(raw)) {
    const a = byId.get(pair.a);
    const b = byId.get(pair.b);
    // Модель могла выдумать ID или поставить человека в две пары разом
    if (!a || !b || used.has(a.id) || used.has(b.id)) continue;

    // Эту пару уже собирали — менеджер её отклонил или они уже знакомы.
    // Предлагать её снова значит гонять менеджера по кругу
    if (seen.has(pairKey(a.id, b.id))) { repeats++; continue; }

    const intros = await buildIntros(a, b, model ?? "");
    const match = await prisma.coffeeMatch.create({
      data: {
        aUserId: a.id, bUserId: b.id,
        reason: pair.reason,
        introA: intros.introA, introB: intros.introB,
      },
    });

    used.add(a.id); used.add(b.id);
    created.push({ id: match.id, aName: a.name, bName: b.name, reason: pair.reason });
  }

  return {
    considered: people.length,
    created: created.length,
    pairs: created,
    note: created.length === 0
      ? (repeats > 0
          ? "Модель предложила только те пары, которые уже были, — новых сочетаний среди свободных участников не нашлось."
          : "Модель не нашла достойных пар среди свободных участников.")
      : (repeats > 0 ? `Повторных пар отброшено: ${repeats}.` : ""),
  };
}
