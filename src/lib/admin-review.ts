/**
 * Проверка аккаунтов панели: что супер-админу стоит поправить в доступах.
 *
 * Страница администраторов раньше показывала только список. Лишний дубль
 * аккаунта, ассистент без привязки к сотруднику (у него пустые «Задачи»)
 * или аккаунт, которым никто не пользуется, были видны, только если знать,
 * куда смотреть. Здесь — те же правила, что действуют на сервере, в виде
 * понятных подсказок. Модуль без базы: его читают и страница, и auth.
 */
import { sectionsFor, type AccessAccount } from "./section-access";

/** «Был в панели» обновляем не чаще раза в 5 минут — панель опрашивает сервер каждые 15 секунд */
export const SEEN_EVERY_MS = 5 * 60_000;
/** С этого дня панель отмечает активность; раньше отметок не было ни у кого */
export const SEEN_TRACKING_SINCE = new Date("2026-11-16T00:00:00+03:00");
/** Аккаунт, которым не пользовались столько дней, — кандидат на удаление */
export const IDLE_DAYS = 30;

const DAY = 86_400_000;

export function seenIsStale(lastSeenAt: Date | string | null | undefined, now = new Date()): boolean {
  return !lastSeenAt || now.getTime() - new Date(lastSeenAt).getTime() >= SEEN_EVERY_MS;
}

/** Разделы, которые открыты только супер-админу и не выдаются ассистенту */
export const SUPER_ONLY_SECTIONS = ["Счета и оплаты", "Тарифы", "Сценарий бота", "Опросы", "Боты", "Интеграции", "Администраторы"];

export interface ReviewAccount extends AccessAccount {
  id: string; name: string; email: string;
  staffUserId: string | null;
  lastSeenAt: string | Date | null;
  isMe?: boolean;
}

/** Когда человек был в панели — по-человечески */
export function seenText(lastSeenAt: string | Date | null, now = new Date()): string {
  if (!lastSeenAt) return `не заходил с ${SEEN_TRACKING_SINCE.toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}`;
  const ms = now.getTime() - new Date(lastSeenAt).getTime();
  if (ms < 10 * 60_000) return "сейчас в панели";
  if (ms < 60 * 60_000) return `был ${Math.round(ms / 60_000)} мин назад`;
  const d = new Date(lastSeenAt);
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const time = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  if (d >= today) return `был сегодня в ${time}`;
  if (d.getTime() >= today.getTime() - DAY) return `был вчера в ${time}`;
  const days = Math.floor((today.getTime() - d.getTime()) / DAY) + 1;
  if (days < 7) return `был ${days} дн. назад`;
  return `был ${d.toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}`;
}

/** Давно не пользуется панелью. Без отметки — только когда отметки ведутся достаточно долго */
export function isIdle(a: Pick<ReviewAccount, "lastSeenAt">, now = new Date()): boolean {
  const since = a.lastSeenAt ? new Date(a.lastSeenAt) : SEEN_TRACKING_SINCE;
  return now.getTime() - since.getTime() > IDLE_DAYS * DAY;
}

export interface Finding {
  tone: "warn" | "info";
  text: string;
  /** Чьи это аккаунты — подсвечиваем их в списке */
  ids: string[];
}

const nameKey = (n: string) => n.trim().toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ");

export function reviewAccounts(list: ReviewAccount[], now = new Date()): Finding[] {
  const out: Finding[] = [];

  const byName = new Map<string, ReviewAccount[]>();
  for (const a of list) {
    const k = nameKey(a.name);
    if (k) byName.set(k, [...(byName.get(k) ?? []), a]);
  }
  for (const same of byName.values()) {
    if (same.length < 2) continue;
    out.push({
      tone: "warn",
      ids: same.map(a => a.id),
      text: `Несколько аккаунтов «${same[0].name}»: ${same.map(a => a.email).join(", ")}. Если это один человек — оставьте тот, которым он входит, второй удалите.`,
    });
  }

  for (const a of list) {
    if (a.role === "super_admin") continue;
    const sections = sectionsFor(a);
    if (sections.length === 0) {
      out.push({ tone: "warn", ids: [a.id], text: `У «${a.name}» не выбран ни один раздел — после входа он ничего не увидит.` });
    } else if (sections.includes("tasks") && !a.staffUserId) {
      out.push({ tone: "warn", ids: [a.id], text: `«${a.name}» не привязан к сотруднику клуба — в «Задачах» у него пусто и создать задачу он не может.` });
    }
  }

  const idle = list.filter(a => !a.isMe && isIdle(a, now));
  if (idle.length) {
    out.push({
      tone: "info",
      ids: idle.map(a => a.id),
      text: `Не заходили больше ${IDLE_DAYS} дней: ${idle.map(a => a.name).join(", ")}. Если человек больше не работает — удалите аккаунт, чтобы доступ не остался открытым.`,
    });
  }

  const supers = list.filter(a => a.role === "super_admin");
  if (supers.length > 3) {
    out.push({
      tone: "info",
      ids: [],
      text: `Супер-администраторов — ${supers.length}. Каждый из них может удалять резидентов и мероприятия, менять ботов и чужие доступы. Если кому-то хватит прав ассистента — переведите его.`,
    });
  }

  return out;
}
