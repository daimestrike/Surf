import { nameKey, type ParsedPerson } from "./import-parse";

/**
 * Сопоставление разобранных строк с уже заведёнными резидентами.
 *
 * Отдельно от базы намеренно: существующих людей передают снаружи, поэтому
 * решение можно прогнать тестом целиком, а не гадать по логам после импорта.
 *
 * Порядок ключей важен. Сначала то, что человек подтвердил сам — Telegram ID,
 * потом телефон и ник, и только в последнюю очередь имя. Имя — самый ненадёжный
 * ключ: полных тёзок в клубе на сотню человек встретить несложно, а склеить
 * двух разных людей хуже, чем завести лишнюю карточку.
 */

export interface ExistingUser {
  id: string;
  firstName: string;
  lastName: string | null;
  telegramId: string | null;
  username: string | null;
  phoneDigits: string | null;
}

export type Decision = "create" | "update" | "conflict";

export interface PlanItem {
  person: ParsedPerson;
  decision: Decision;
  /** С кем сопоставили — для update и conflict */
  matchId?: string;
  matchName?: string;
  /** Чем именно совпало: это менеджер и проверяет глазами */
  matchedBy?: "telegramId" | "phone" | "username" | "name";
  /** Что изменится у существующей карточки */
  changes?: string[];
}

export interface Plan {
  items: PlanItem[];
  counts: { create: number; update: number; conflict: number };
}

/** Поля, которые импорт может дописать в карточку */
const FIELDS = ["lastName", "phone", "username", "telegramId", "bizField", "bizDescription", "about", "internalNote", "mmGroup"] as const;

const LABELS: Record<string, string> = {
  lastName: "фамилия", phone: "телефон", username: "ник", telegramId: "Telegram ID",
  bizField: "направление", bizDescription: "описание бизнеса", about: "описание",
  internalNote: "заметка", mmGroup: "группа ММ",
};

export function buildPlan(people: ParsedPerson[], existing: ExistingUser[]): Plan {
  const byTelegram = new Map<string, ExistingUser>();
  const byPhone = new Map<string, ExistingUser>();
  const byUsername = new Map<string, ExistingUser>();
  const byName = new Map<string, ExistingUser[]>();

  for (const u of existing) {
    if (u.telegramId) byTelegram.set(u.telegramId, u);
    if (u.phoneDigits) byPhone.set(u.phoneDigits, u);
    if (u.username) byUsername.set(u.username.toLowerCase(), u);
    const key = nameKey(`${u.firstName} ${u.lastName ?? ""}`);
    if (key) byName.set(key, [...(byName.get(key) ?? []), u]);
  }

  const items: PlanItem[] = people.map(person => {
    const strong =
      (person.telegramId ? byTelegram.get(person.telegramId) : null) ??
      (person.phoneDigits ? byPhone.get(person.phoneDigits) : null) ??
      (person.username ? byUsername.get(person.username.toLowerCase()) : null);

    if (strong) {
      const matchedBy = person.telegramId && byTelegram.get(person.telegramId)?.id === strong.id
        ? "telegramId"
        : person.phoneDigits && byPhone.get(person.phoneDigits)?.id === strong.id
          ? "phone"
          : "username";
      return {
        person, decision: "update", matchId: strong.id,
        matchName: fullName(strong), matchedBy,
        changes: changesFor(person, strong),
      };
    }

    // Надёжного ключа нет — смотрим на имя, но решать за менеджера не беремся
    const sameName = byName.get(nameKey(`${person.firstName} ${person.lastName ?? ""}`)) ?? [];
    if (sameName.length > 0) {
      return {
        person, decision: "conflict", matchId: sameName[0].id,
        matchName: fullName(sameName[0]), matchedBy: "name",
        changes: changesFor(person, sameName[0]),
      };
    }

    return { person, decision: "create" };
  });

  return {
    items,
    counts: {
      create: items.filter(i => i.decision === "create").length,
      update: items.filter(i => i.decision === "update").length,
      conflict: items.filter(i => i.decision === "conflict").length,
    },
  };
}

const fullName = (u: ExistingUser) => `${u.firstName}${u.lastName ? " " + u.lastName : ""}`;

/**
 * Что импорт допишет в карточку. Пустые ячейки файла ничего не затирают:
 * в рабочей таблице половина полей пустая, и «обновление» стёрло бы то,
 * что менеджер заполнял руками.
 */
function changesFor(person: ParsedPerson, user: ExistingUser): string[] {
  const out: string[] = [];
  for (const field of FIELDS) {
    const value = person[field as keyof ParsedPerson];
    if (!value) continue;
    // Сверяем только то, что есть в карточке; остальное просто дописываем
    if (field === "lastName" && user.lastName) continue;
    if (field === "username" && user.username) continue;
    if (field === "telegramId" && user.telegramId) continue;
    if (field === "phone" && user.phoneDigits) continue;
    out.push(LABELS[field] ?? field);
  }
  return out;
}
