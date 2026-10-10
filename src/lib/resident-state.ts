/**
 * Кто этот человек для клуба — одним словом.
 *
 * У карточки два независимых поля: `status` (открыт ли доступ к боту) и
 * `stage` (этап в клубе: внедрение, в клубе, вышел). Раздел «Резиденты»
 * показывал их по отдельности, и у одного человека висело сразу «вышел»,
 * «Заблок.» и красное «Просрочено» — три значка про одно и то же событие.
 * Список, карточка и фильтр говорили разными словами: «Активен» в шапке,
 * «В боте» в фильтре, «В клубе» на доске воронки.
 *
 * Здесь оба поля сводятся в одно состояние с понятной подписью. Им пользуются
 * и список, и карточка, поэтому слова везде одни и те же.
 *
 * Модуль без базы: его импортируют клиентские страницы.
 */

import { membershipState } from "./membership";

export type ResidentState =
  /** Сотрудник клуба: ботом пользуется, членство с него не спрашивают */
  | "staff"
  /** Вышел из клуба — через этап «Вышел», с причиной */
  | "left"
  /** Доступ к боту закрыт вручную, но из клуба человек не выходил */
  | "blocked"
  /** Карточка есть, а в бот человек ещё не зашёл — нужна ссылка-приглашение */
  | "invited"
  /** Первые недели в клубе */
  | "onboarding"
  /** Действующий резидент */
  | "member";

export interface ResidentLike {
  status: string;
  stage: string;
  isStaff: boolean;
  telegramId: string | null;
}

export function residentState(u: ResidentLike): ResidentState {
  if (u.isStaff) return "staff";
  // Выход закрывает и доступ — но человеку важнее «вышел», а не «заблокирован»
  if (u.stage === "left") return "left";
  if (u.status !== "active") return "blocked";
  // Без Telegram ID бот человеку не напишет — это главное, что с ним надо сделать
  if (!u.telegramId) return "invited";
  if (u.stage === "onboarding") return "onboarding";
  return "member";
}

export interface StateInfo {
  label: string;
  /** Подпись во множественном числе — для фильтра */
  plural: string;
  /** Что это значит и что делать — для подсказки */
  hint: string;
  variant: "success" | "warning" | "destructive" | "secondary" | "default";
  /** Свой цвет, если вариантов бейджа не хватает */
  className?: string;
}

export const STATE_INFO: Record<ResidentState, StateInfo> = {
  member: {
    label: "В клубе", plural: "В клубе",
    hint: "Действующий резидент, бот с ним на связи",
    variant: "success",
  },
  onboarding: {
    label: "Внедрение", plural: "На внедрении",
    hint: "Первые недели в клубе: бот присылает шаги внедрения",
    variant: "default", className: "bg-teal-50 text-teal-700",
  },
  invited: {
    label: "Не вошёл в бот", plural: "Не вошли в бот",
    hint: "Карточка есть, но человек ещё не открыл бота. Отправьте ему ссылку-приглашение из карточки",
    variant: "warning",
  },
  blocked: {
    label: "Доступ закрыт", plural: "Доступ закрыт",
    hint: "Бот не отвечает этому человеку. Из клуба он не выходил — откройте доступ, когда вопрос решён",
    variant: "destructive",
  },
  left: {
    label: "Вышел из клуба", plural: "Вышли из клуба",
    hint: "Вышел с указанной причиной: доступ к боту закрыт, из групп выведен. Вернуть — кнопкой «Вернуть в клуб» в блоке «Путь в клубе»",
    variant: "secondary",
  },
  staff: {
    label: "Сотрудник", plural: "Сотрудники",
    hint: "Сотрудник клуба: пользуется ботом, членство не нужно",
    variant: "secondary",
  },
};

/**
 * Состояния, в которых человек сейчас в клубе. Закрытый доступ сюда входит:
 * из клуба человек не выходил, и срок членства у него идёт
 */
export const IN_CLUB: readonly ResidentState[] = ["member", "onboarding", "invited", "blocked"];

/** Порядок в списке: сначала те, кто в клубе, внизу — вышедшие */
export const STATE_ORDER: readonly ResidentState[] = ["invited", "onboarding", "member", "blocked", "staff", "left"];

/**
 * Имеет ли смысл говорить о сроке членства.
 *
 * У сотрудника его нет, а у вышедшего красное «Просрочено» читалось как долг,
 * хотя человек просто ушёл. Членство считаем только у тех, кто ещё в клубе.
 */
export function tracksMembership(u: ResidentLike): boolean {
  return !u.isStaff && u.stage !== "left";
}

/**
 * Состояние членства для фильтра. У тех, кому членство не положено, — null:
 * они не попадают ни в «Действует», ни в «Не заведено».
 */
export function membershipFilterState(u: ResidentLike & { paidUntil: string | Date | null }, now = new Date()) {
  return tracksMembership(u) ? membershipState(u.paidUntil, now) : null;
}

/**
 * Можно ли открыть доступ к боту кнопкой.
 *
 * Вышедшему — нельзя: доступ открылся бы, а этап остался бы «вышел», и человек
 * оказался бы ни в клубе, ни вне его. Вернуть в клуб — сменой этапа.
 */
export function canToggleAccess(u: ResidentLike): boolean {
  return u.stage !== "left";
}

/**
 * Платящий резидент — тот, у кого членство оплачено на сегодня.
 *
 * «Резидентов» раньше считали по всем карточкам в клубе, и в число попадали
 * и те, кому членство не заводили, и должники, и приглашённые. Резидент клуба —
 * это тот, кто платит: срок членства не истёк (в том числе «истекает» — он ещё
 * оплачен). Остальные остаются в «всего» и видны фильтрами.
 */
export function isPaying(u: ResidentLike & { paidUntil: string | Date | null }, now = new Date()): boolean {
  if (!tracksMembership(u)) return false;
  const state = membershipState(u.paidUntil, now);
  return state === "active" || state === "expiring";
}
