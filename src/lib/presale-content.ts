import { prisma } from "./prisma";
export * from "./presale-shared";
import { ALL_DEFAULTS, DEFAULT_SCREENS, REQUESTS } from "./presale-shared";

/**
 * Работа с базой поверх справочников из presale-shared.
 * Импортировать только на сервере — здесь Prisma.
 */

/**
 * Тексты одного бота: значения по умолчанию, поверх которых легли правки из панели.
 *
 * Остались ради старых правок: сценарий теперь хранится экранами (PresaleScreen),
 * а эта таблица нужна один раз — чтобы перенести в них уже утверждённые тексты.
 */
export async function loadTexts(botId: string): Promise<Record<string, string>> {
  const rows = await prisma.presaleText.findMany({ where: { botId } });
  const out = { ...ALL_DEFAULTS };
  for (const row of rows) {
    // Пустую строку в панели считаем «вернуть как было», иначе экран молча исчезнет
    if (row.text.trim()) out[row.key] = row.text;
  }
  return out;
}

/**
 * Воронка бота. Если её ещё нет — собираем сценарий по умолчанию.
 *
 * Тексты, которые менеджер успел утвердить в старой версии раздела, переносим
 * в блоки: иначе первое же открытие страницы откатило бы формулировки к коду.
 */
export async function ensureScreens(botId: string) {
  const existing = await prisma.presaleScreen.count({ where: { botId } });
  if (existing > 0) return;

  const t = await loadTexts(botId);
  await prisma.$transaction(
    DEFAULT_SCREENS.map((s, i) =>
      prisma.presaleScreen.create({
        data: {
          botId,
          key: s.key,
          title: s.title,
          kind: s.kind,
          text: t[s.key] ?? s.text,
          buttonLabel: s.buttonLabel ? t[`btn:${s.key === "request" ? "answer" : s.key}`] ?? s.buttonLabel : "",
          answers: s.answers
            ? JSON.stringify(
                Object.fromEntries(REQUESTS.map(r => [r.key, t[`answer:${r.key}`] ?? s.answers![r.key] ?? ""]))
              )
            : "{}",
          order: (i + 1) * 10,
        },
      })
    )
  );
}

/** Экраны воронки по порядку. `activeOnly` — то, что реально увидит человек */
export async function loadScreens(botId: string, activeOnly = true) {
  await ensureScreens(botId);
  return prisma.presaleScreen.findMany({
    where: activeOnly ? { botId, isActive: true } : { botId },
    orderBy: [{ order: "asc" }, { createdAt: "asc" }],
  });
}

/** Ответы экрана-вопроса. Битый JSON не должен ронять воронку */
export function parseAnswers(json: string): Record<string, string> {
  try {
    const data = JSON.parse(json || "{}");
    return data && typeof data === "object" ? (data as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** Резиденты для блока «Люди» — только включённые, в заданном порядке */
export async function loadPeople(botId: string) {
  return prisma.presalePerson.findMany({
    where: { botId, isActive: true },
    orderBy: [{ order: "asc" }, { createdAt: "asc" }],
  });
}
