/**
 * Картинки рассылки. Хранятся в Broadcast.images JSON-массивом адресов:
 * загруженные через панель (/api/payment-image/…) или внешние ссылки.
 * Одна картинка уходит фото с подписью, несколько — альбомом (лимит Telegram — 10).
 * Файл без серверных зависимостей: им пользуется и форма в браузере.
 */
export const MAX_BROADCAST_IMAGES = 10;

export function parseImages(raw: string | null | undefined): string[] {
  try {
    const list = JSON.parse(raw || "[]");
    return Array.isArray(list) ? list.filter((u): u is string => typeof u === "string" && u.length > 0) : [];
  } catch {
    return [];
  }
}

/** Проверка списка из запроса: строки, без дублей, не больше лимита */
export function validateImages(
  value: unknown,
  isAllowed: (url: string) => boolean
): { ok: true; images: string[] } | { ok: false; error: string } {
  if (value == null) return { ok: true, images: [] };
  if (!Array.isArray(value)) return { ok: false, error: "Картинки должны быть списком" };
  const images = [...new Set(value.map(v => String(v ?? "").trim()).filter(Boolean))];
  if (images.length > MAX_BROADCAST_IMAGES) return { ok: false, error: `Не больше ${MAX_BROADCAST_IMAGES} картинок — таков лимит альбома в Telegram` };
  if (images.some(u => !isAllowed(u))) return { ok: false, error: "Картинку нужно загрузить заново" };
  return { ok: true, images };
}
