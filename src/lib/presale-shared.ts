
/**
 * Справочники и тексты воронки — без обращений к базе.
 *
 * Вынесено отдельно намеренно: этот модуль импортируют клиентские страницы
 * панели, а всё, что тянет Prisma, в браузерный бандл попадать не должно.
 *
 * Тексты воронки знакомства с клубом.
 *
 * Здесь лежит сценарий по умолчанию — то, из чего воронка собирается у нового
 * бота. Дальше она живёт в базе (PresaleScreen): менеджер добавляет блоки,
 * меняет их местами и удаляет лишние, не трогая код.
 *
 * Формат — HTML Telegram, и только те теги, которые он понимает: b, i, s, code, a.
 * Списки делаем строками с «— »: ul и li Telegram не разбирает, сообщение с ними
 * придёт сломанным.
 */

export const ROLES = [
  { key: "owner", label: "Собственник" },
  { key: "top", label: "Топ-менеджер" },
] as const;

export const CITIES = [
  { key: "krd", label: "Краснодар" },
  { key: "other", label: "Другой город" },
] as const;

/** Четыре запроса со слайда «Что сейчас актуально вам?» */
export const REQUESTS = [
  { key: "decisions", label: "Сильнее принимать решения" },
  { key: "ceiling", label: "Чувствую потолок в развитии" },
  { key: "people", label: "Не хватает нужных людей" },
  { key: "focus", label: "Не хватает фокуса и энергии" },
] as const;

/**
 * Подпись по значению из заявки. Старые заявки хранят код («owner»), новые —
 * саму подпись («Собственник»): варианты теперь настраиваются, и кода у них
 * может не быть. Что не нашли в списке — показываем как есть.
 */
export const labelOf = (
  list: readonly { key: string; label: string }[],
  value: string | null | undefined
) => list.find(x => x.key === value)?.label ?? value ?? "";

/**
 * Тексты по умолчанию. Взяты из концепции; менеджер правит их в панели.
 *
 * Ключ «mission» намеренно оставлен заготовкой: миссия и пять ценностей — один
 * из пунктов, которые концепция отправляет на утверждение Артуру.
 */
export const DEFAULT_TEXTS: Record<string, string> = {
  intro:
    "Если вы здесь, скорее всего, вы уже многое построили в бизнесе. И заметили: " +
    "чем выше вы растёте, тем меньше вокруг людей, с которыми можно открыто обсуждать " +
    "решения, ошибки и следующий уровень.\n\n" +
    "Именно поэтому появился <b>Квантум</b> — окружение, где можно говорить на одном языке.",

  role: "Пара коротких вопросов, чтобы разговор был по делу.\n\nВы собственник или топ-менеджер?",

  city: "В каком городе основной бизнес?",

  environment:
    "<b>Квантум — четвёртое окружение</b>\n\n" +
    "— <b>Семья</b> — поддерживает, но не всегда понимает бизнес\n" +
    "— <b>Друзья</b> — рядом, но могут жить в другой реальности\n" +
    "— <b>Команда</b> — понимает бизнес, но вы остаётесь руководителем\n" +
    "— <b>Квантум</b> — люди, которым не нужно объяснять ответственность собственника\n\n" +
    "Здесь можно говорить о росте, деньгах, команде, ошибках, партнёрстве и сложных " +
    "решениях, не тратя время на то, чтобы объяснить контекст.",

  mission:
    "<b>Зачем существует Квантум</b>\n\n" +
    "Собрать предпринимателей, рядом с которыми хочется расти, и сделать так, " +
    "чтобы сильные решения рождались быстрее.\n\n" +
    "<i>Миссия и пять ценностей — на утверждении. Отредактируйте этот текст " +
    "в панели, раздел «Воронка».</i>",

  people:
    "<b>Люди клуба</b>\n\n" +
    "Дело не в количестве резидентов, а в том, с кем именно вы окажетесь в одном окружении.",

  request: "Что вам сейчас ближе всего?",

  "answer:decisions":
    "Тогда вам нужен не совет, а <b>взгляд равных</b>. В команде вы всегда руководитель, " +
    "и там решение проверить не на ком.\n\n" +
    "В Квантуме разбор ведут люди, которые сами принимают такие решения и знают цену ошибке.",

  "answer:ceiling":
    "Потолок почти всегда упирается не в усилия, а в <b>модель</b>. " +
    "Рядом нет примера, который был бы на шаг впереди.\n\n" +
    "В Квантуме такой пример есть — люди другого масштаба, у которых можно спросить напрямую.",

  "answer:people":
    "Нужные люди редко находятся через объявления — их приводит <b>доверие</b>.\n\n" +
    "В Квантуме сначала люди видят, как вы думаете и держите слово, и только потом " +
    "появляются рекомендации, партнёрства и совместные проекты.",

  "answer:focus":
    "Фокус держится не на силе воли, а на <b>среде</b>.\n\n" +
    "Когда рядом люди, которые делают, планка поднимается сама — и то, что откладывалось " +
    "месяцами, начинает двигаться.",

  mastermind:
    "<b>Мастермайнд — флагман клуба</b>\n\n" +
    "Не лекция. Не мотивационная встреча. Не советы из теории.\n\n" +
    "Постоянная группа предпринимателей знает контекст бизнеса друг друга. " +
    "Вы приходите с реальной задачей, получаете вопросы, опыт, гипотезы и видите слепые зоны.\n\n" +
    "— группа 8–10 человек\n" +
    "— регулярные встречи\n" +
    "— глубокие разборы\n\n" +
    "<b>Другие форматы</b>\n" +
    "— закрытые бизнес-встречи\n" +
    "— бизнес-экскурсии\n" +
    "— Квантум Кофе\n" +
    "— бизнес-завтраки\n" +
    "— спорт, падел, тренировки\n" +
    "— ужины и поездки\n" +
    "— семейные события",

  networking:
    "<b>Квантум — не про нетворкинг</b>\n\n" +
    "Можно собрать тысячу визиток и не получить ни одного настоящего контакта.\n\n" +
    "Здесь сначала возникает доверие: люди видят, как вы думаете, принимаете решения, " +
    "держите слово и ведёте бизнес. И только потом появляются рекомендации, партнёрства " +
    "и совместные проекты.",

  cta:
    "<b>Лучший способ понять Квантум — оказаться внутри.</b>\n\n" +
    "Потенциальных резидентов приглашаем на отдельные гостевые мероприятия: " +
    "познакомиться с людьми и почувствовать атмосферу.",

  phone:
    "Оставьте номер — менеджер свяжется с вами и подберёт ближайшую встречу.",

  done:
    "Готово 🤝\n\nМенеджер свяжется с вами и пришлёт приглашение на ближайшую встречу.",
};

/** Кнопки воронки. Тоже правятся в панели — это часть текста экрана */
export const DEFAULT_BUTTONS: Record<string, string> = {
  "btn:intro": "Посмотреть Квантум изнутри →",
  "btn:environment": "Дальше →",
  "btn:mission": "Дальше →",
  "btn:people": "Дальше →",
  "btn:answer": "Что есть в клубе →",
  "btn:mastermind": "Дальше →",
  "btn:networking": "Дальше →",
  "btn:cta": "Получить приглашение",
};

export const ALL_DEFAULTS = { ...DEFAULT_TEXTS, ...DEFAULT_BUTTONS };

/**
 * Виды экранов.
 *
 * «message» — обычный блок рассказа: их в воронке может быть сколько угодно.
 * Остальные несут логику (пишут ответ в заявку, показывают людей, берут телефон),
 * поэтому существуют максимум в одном экземпляре.
 */
export const SCREEN_KINDS = [
  { kind: "message", label: "Рассказ", hint: "Текст, картинка или кружок и кнопка «дальше»", unique: false },
  { kind: "role", label: "Вопрос о роли", hint: "Собственник или топ-менеджер — ответ уходит в заявку", unique: true },
  { kind: "city", label: "Вопрос о городе", hint: "Краснодар или другой — ответ уходит в заявку", unique: true },
  { kind: "request", label: "Вопрос о запросе", hint: "Четыре варианта, у каждого свой ответ", unique: true },
  { kind: "people", label: "Люди клуба", hint: "Карточки резидентов из блока «Люди»", unique: true },
  { kind: "phone", label: "Просьба телефона", hint: "Кнопка «поделиться номером»", unique: true },
  { kind: "done", label: "Заявка принята", hint: "Прощание и уведомление менеджеру", unique: true },
] as const;

export type ScreenKind = (typeof SCREEN_KINDS)[number]["kind"];

export const kindInfo = (kind: string) =>
  SCREEN_KINDS.find(k => k.kind === kind) ?? SCREEN_KINDS[0];

/** Экраны, которых в воронке может быть только один */
export const isUniqueKind = (kind: string) => kindInfo(kind).unique;

export interface ScreenBlueprint {
  key: string;
  title: string;
  kind: ScreenKind;
  text: string;
  buttonLabel: string;
  answers?: Record<string, string>;
}

/**
 * Воронка по умолчанию — тот же сценарий, что был зашит в коде.
 * Создаётся боту один раз, при первом открытии раздела или первом /start.
 */
export const DEFAULT_SCREENS: ScreenBlueprint[] = [
  { key: "intro", title: "Приветствие", kind: "message", text: DEFAULT_TEXTS.intro, buttonLabel: DEFAULT_BUTTONS["btn:intro"] },
  { key: "role", title: "Вопрос о роли", kind: "role", text: DEFAULT_TEXTS.role, buttonLabel: "" },
  { key: "city", title: "Вопрос о городе", kind: "city", text: DEFAULT_TEXTS.city, buttonLabel: "" },
  { key: "environment", title: "Четвёртое окружение", kind: "message", text: DEFAULT_TEXTS.environment, buttonLabel: DEFAULT_BUTTONS["btn:environment"] },
  { key: "mission", title: "Миссия и ценности", kind: "message", text: DEFAULT_TEXTS.mission, buttonLabel: DEFAULT_BUTTONS["btn:mission"] },
  { key: "people", title: "Люди клуба", kind: "people", text: DEFAULT_TEXTS.people, buttonLabel: DEFAULT_BUTTONS["btn:people"] },
  {
    key: "request", title: "Вопрос о запросе", kind: "request",
    text: DEFAULT_TEXTS.request, buttonLabel: DEFAULT_BUTTONS["btn:answer"],
    answers: {
      decisions: DEFAULT_TEXTS["answer:decisions"],
      ceiling: DEFAULT_TEXTS["answer:ceiling"],
      people: DEFAULT_TEXTS["answer:people"],
      focus: DEFAULT_TEXTS["answer:focus"],
    },
  },
  { key: "mastermind", title: "Мастермайнд и форматы", kind: "message", text: DEFAULT_TEXTS.mastermind, buttonLabel: DEFAULT_BUTTONS["btn:mastermind"] },
  { key: "networking", title: "Не про нетворкинг", kind: "message", text: DEFAULT_TEXTS.networking, buttonLabel: DEFAULT_BUTTONS["btn:networking"] },
  { key: "cta", title: "Приглашение", kind: "message", text: DEFAULT_TEXTS.cta, buttonLabel: DEFAULT_BUTTONS["btn:cta"] },
  { key: "phone", title: "Просьба телефона", kind: "phone", text: DEFAULT_TEXTS.phone, buttonLabel: "" },
  { key: "done", title: "Заявка принята", kind: "done", text: DEFAULT_TEXTS.done, buttonLabel: "" },
];

/** Свободный ключ для нового блока: k1, k2, … — лишь бы не совпал с занятыми */
export function nextScreenKey(taken: readonly string[]): string {
  for (let i = 1; ; i++) {
    const key = `block${i}`;
    if (!taken.includes(key)) return key;
  }
}

// ─── Кнопки блока ───────────────────────────────────────────────────────────

/**
 * Что делает кнопка под блоком.
 *
 * Раньше у блока была одна кнопка и одно действие — «дальше по порядку».
 * Теперь кнопок сколько нужно, и каждая ведёт куда скажет менеджер:
 * к следующему блоку, к конкретному, к просьбе телефона или по ссылке наружу.
 */
export const BUTTON_ACTIONS = [
  { action: "next", label: "Следующий блок", hint: "Дальше по порядку" },
  { action: "goto", label: "К блоку…", hint: "К выбранному блоку воронки" },
  { action: "phone", label: "Попросить телефон", hint: "Сразу к блоку с телефоном" },
  { action: "url", label: "Открыть ссылку", hint: "Внешняя ссылка — сайт, канал, документ" },
] as const;

export type ButtonAction = (typeof BUTTON_ACTIONS)[number]["action"];

export interface ScreenButton {
  text: string;
  action: ButtonAction;
  /** Для goto — id блока, для url — адрес. Остальным не нужен */
  target?: string;
}

/** Больше — клавиатура в Telegram уезжает за экран телефона */
export const MAX_BUTTONS = 6;

/** Разбор JSON из базы. Мусор не должен ронять ни бота, ни панель */
export function parseButtons(json: string | null | undefined): ScreenButton[] {
  try {
    const data = JSON.parse(json || "[]");
    if (!Array.isArray(data)) return [];
    return data
      .filter((b): b is ScreenButton =>
        !!b && typeof b === "object" && typeof b.text === "string" &&
        BUTTON_ACTIONS.some(a => a.action === b.action)
      )
      .map(b => ({ text: b.text.trim(), action: b.action, ...(b.target ? { target: String(b.target).trim() } : {}) }))
      .filter(b => b.text)
      .slice(0, MAX_BUTTONS);
  } catch {
    return [];
  }
}

/** Проверка перед сохранением — понятная причина вместо молчаливого отказа */
export function validateButtons(buttons: ScreenButton[]): string | null {
  if (buttons.length > MAX_BUTTONS) return `Не больше ${MAX_BUTTONS} кнопок на блок`;
  for (const b of buttons) {
    if (!b.text.trim()) return "У кнопки нет текста";
    if (b.text.length > 40) return `Слишком длинная подпись: «${b.text.slice(0, 20)}…» — Telegram обрежет`;
    if (b.action === "goto" && !b.target) return `Кнопка «${b.text}»: не выбран блок`;
    if (b.action === "url") {
      if (!b.target) return `Кнопка «${b.text}»: нет ссылки`;
      if (!/^https?:\/\/\S+$/i.test(b.target)) return `Кнопка «${b.text}»: ссылка должна начинаться с http:// или https://`;
    }
  }
  return null;
}


// ─── Варианты ответа ────────────────────────────────────────────────────────

/**
 * Один вариант ответа на вопрос. У вопроса о запросе к варианту прилагается
 * текст, который бот отвечает после выбора.
 */
export interface AnswerOption {
  key: string;
  label: string;
  answer?: string;
  /** Куда ведёт нажатие. Пусто — к следующему блоку по порядку */
  action?: OptionAction;
  /** Для goto — id блока */
  target?: string;
}

/**
 * Куда ведёт вариант ответа. Тот же набор, что у кнопок, без внешней ссылки:
 * ссылка не даёт записать ответ, а вопрос без ответа теряет смысл.
 */
export const OPTION_ACTIONS = [
  { action: "next", label: "Следующий блок", hint: "Дальше по порядку" },
  { action: "goto", label: "К блоку…", hint: "К выбранному блоку — так ветвится сценарий" },
  { action: "phone", label: "Попросить телефон", hint: "Сразу к блоку с телефоном" },
] as const;
export type OptionAction = (typeof OPTION_ACTIONS)[number]["action"];

/** Больше — клавиатура в Telegram уезжает за экран телефона */
export const MAX_OPTIONS = 8;

/** Встроенные варианты каждого типа вопроса — с ними воронка заводится */
export function defaultOptions(kind: string, legacyAnswers: Record<string, string> = {}): AnswerOption[] {
  const base =
    kind === "role" ? ROLES :
    kind === "city" ? CITIES :
    kind === "request" ? REQUESTS : [];
  return base.map(o => ({
    key: o.key, label: o.label,
    ...(kind === "request" ? { answer: legacyAnswers[o.key] ?? "" } : {}),
  }));
}

export function parseOptions(json: string | null | undefined): AnswerOption[] {
  try {
    const data = JSON.parse(json || "[]");
    if (!Array.isArray(data)) return [];
    return data
      .filter((o): o is AnswerOption => !!o && typeof o === "object" && typeof o.label === "string")
      .map((o, i) => ({
        key: String(o.key || `o${i}`).trim(),
        label: o.label.trim(),
        ...(typeof o.answer === "string" ? { answer: o.answer } : {}),
        ...(OPTION_ACTIONS.some(a => a.action === o.action) ? { action: o.action as OptionAction } : {}),
        ...(o.target ? { target: String(o.target).trim() } : {}),
      }))
      .filter(o => o.label)
      .slice(0, MAX_OPTIONS);
  } catch {
    return [];
  }
}

/**
 * Варианты конкретного блока: свои, если менеджер их задал, иначе встроенные.
 * Старое поле answers подмешиваем во встроенные, чтобы уже написанные ответы
 * не пропали при первом открытии редактора.
 */
export function optionsFor(screen: { kind: string; options: string; answers: string }): AnswerOption[] {
  const custom = parseOptions(screen.options);
  if (custom.length > 0) return custom;
  let legacy: Record<string, string> = {};
  try { legacy = JSON.parse(screen.answers || "{}"); } catch { /* мусор — без ответов */ }
  return defaultOptions(screen.kind, legacy);
}

export function validateOptions(options: AnswerOption[]): string | null {
  if (options.length < 2) return "У вопроса должно быть хотя бы два варианта ответа";
  if (options.length > MAX_OPTIONS) return `Не больше ${MAX_OPTIONS} вариантов`;
  const keys = new Set<string>();
  for (const o of options) {
    if (!o.label.trim()) return "У варианта нет текста";
    if (o.label.length > 40) return `Слишком длинный вариант: «${o.label.slice(0, 20)}…» — Telegram обрежет`;
    if (keys.has(o.key)) return "У двух вариантов одинаковый ключ";
    keys.add(o.key);
    if (o.action === "goto" && !o.target) return `Вариант «${o.label}»: не выбран блок`;
  }
  return null;
}

// ─── Ветки сценария ─────────────────────────────────────────────────────────

/**
 * Кому показывать блок. Сценарий один, но ветки в нём разные: собственнику —
 * свои блоки, топ-менеджеру — свои. Раньше это делали переходами «к блоку…»,
 * и ветка собственника по кнопке «дальше» перетекала в блоки топ-менеджера.
 * Теперь у блока есть условие, и «дальше» пропускает блоки чужой ветки.
 *
 * Условие — по ответу на вопрос воронки: роль, город или запрос.
 */
export const BRANCH_KINDS = [
  { kind: "role", label: "Роль" },
  { kind: "city", label: "Город" },
  { kind: "request", label: "Запрос" },
] as const;
export type BranchKind = (typeof BRANCH_KINDS)[number]["kind"];

export interface ShowIf {
  kind: BranchKind;
  /** Ключи вариантов ответа: блок видят те, кто выбрал любой из них */
  keys: string[];
}

export function parseShowIf(json: string | null | undefined): ShowIf | null {
  try {
    const data = JSON.parse(json || "null");
    if (!data || typeof data !== "object") return null;
    if (!BRANCH_KINDS.some(b => b.kind === data.kind)) return null;
    const keys = Array.isArray(data.keys) ? data.keys.map((k: unknown) => String(k).trim()).filter(Boolean) : [];
    return keys.length ? { kind: data.kind, keys: [...new Set<string>(keys)] } : null;
  } catch {
    return null;
  }
}

type QuestionScreen = { kind: string; options: string; answers: string; isActive?: boolean };
type LeadAnswers = { role?: string | null; city?: string | null; request?: string | null };

/**
 * Видит ли человек блок. Без условия — видят все. Вопроса, по которому
 * ветвится блок, в воронке нет (удалили, выключили) — тоже все: иначе ветка
 * пропала бы молча. Человек ещё не ответил — не видит.
 *
 * В заявке лежит подпись варианта (у старых заявок — код), поэтому сверяем
 * и то и другое.
 */
export function inBranch(screen: { showIf?: string | null }, lead: LeadAnswers, screens: readonly QuestionScreen[]): boolean {
  const cond = parseShowIf(screen.showIf);
  if (!cond) return true;
  const question = screens.find(s => s.kind === cond.kind && s.isActive !== false);
  if (!question) return true;
  const answer = (lead[cond.kind] ?? "").trim();
  if (!answer) return false;
  return optionsFor(question).some(o => cond.keys.includes(o.key) && (o.label === answer || o.key === answer));
}

/** Подпись ветки для панели: «Роль: Собственник, Топ-менеджер» */
export function branchLabel(showIf: string | null | undefined, screens: readonly QuestionScreen[]): string {
  const cond = parseShowIf(showIf);
  if (!cond) return "";
  const question = screens.find(s => s.kind === cond.kind);
  const labels = question ? optionsFor(question).filter(o => cond.keys.includes(o.key)).map(o => o.label) : [];
  const kind = BRANCH_KINDS.find(b => b.kind === cond.kind)!.label;
  return `${kind}: ${labels.length ? labels.join(", ") : "варианты удалены"}`;
}

/** Проверка перед сохранением. Вопрос, по которому ветвится блок, должен стоять раньше него */
export function validateShowIf(cond: ShowIf | null, screen: { kind: string; order: number }, screens: readonly (QuestionScreen & { order: number })[]): string | null {
  if (!cond) return null;
  if (screen.kind === cond.kind) return "Блок не может зависеть от ответа на самого себя";
  if (screen.kind === "done" || screen.kind === "phone") return "Телефон и «Заявка принята» видят все — иначе заявка не дойдёт до менеджера";
  const question = screens.find(s => s.kind === cond.kind);
  if (!question) return "В воронке нет такого вопроса — сначала добавьте его";
  if (question.order >= screen.order) return "Вопрос, по которому ветвится блок, должен стоять раньше него";
  const keys = optionsFor(question).map(o => o.key);
  if (!cond.keys.every(k => keys.includes(k))) return "Такого варианта ответа у вопроса нет";
  return null;
}
