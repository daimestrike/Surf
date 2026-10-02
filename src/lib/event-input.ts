/** Общие правила для полей мероприятия. */

/**
 * Лимит мест. Ноль, пустая строка и null означают «без ограничения» —
 * лимит включается тумблером в форме и по умолчанию выключен.
 * Возвращает null, если значение вообще не похоже на число.
 */
export function parseSeats(value: unknown): number | null {
  if (value === null || value === undefined || value === "" || value === false) return 0;
  const n = typeof value === "number" ? value : parseInt(String(value), 10);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

/** Есть ли у мероприятия ограничение по местам */
export function hasSeatLimit(maxParticipants: number): boolean {
  return maxParticipants > 0;
}

/** Сколько мест осталось. Для мероприятия без лимита — null. */
export function seatsLeft(maxParticipants: number, taken: number): number | null {
  return hasSeatLimit(maxParticipants) ? Math.max(0, maxParticipants - taken) : null;
}

/** Текст про места для бота и панели */
export function seatsLabel(maxParticipants: number, taken: number): string {
  if (!hasSeatLimit(maxParticipants)) return "Мест хватит всем";
  const left = maxParticipants - taken;
  return left > 0 ? `${left} из ${maxParticipants}` : "Мест нет";
}

/**
 * Сумму приводим к целым рублям. Ноль и мусор означают «сумма не указана» —
 * это законное состояние: цену иногда объявляют позже.
 */
export function parsePrice(value: unknown): number | null {
  if (value === null || value === undefined || value === "" || value === false) return 0;
  const n = typeof value === "number" ? value : parseInt(String(value).replace(/\s/g, ""), 10);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

/**
 * Стоимость участия одной фразой — для бота, панели, анонса и промта ИИ.
 * Считать её на месте нельзя: именно так в списке мероприятий появилось
 * «Мест нет» там, где ограничения не было.
 */
export function priceLabel(event: { isFree: boolean; price: number }): string {
  if (event.isFree) return "Бесплатно";
  if (event.price > 0) return `${event.price.toLocaleString("ru-RU")} ₽`;
  return "Стоимость уточняется";
}
