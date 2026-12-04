import { parseDateInput } from "@/lib/msk";
import { TEXT_KEYS } from "@/lib/tournament";
import { isHttpUrl } from "@/lib/user-input";

/** Поля турнира из формы панели. create — обязательны название и дата */
export function tournamentData(b: Record<string, unknown>, create: boolean): Record<string, unknown> | { error: string } {
  const data: Record<string, unknown> = {};
  if (b.title !== undefined) {
    const title = String(b.title ?? "").trim();
    if (!title) return { error: "Укажите название турнира" };
    data.title = title.slice(0, 200);
  }
  if (b.date !== undefined) {
    const date = parseDateInput(b.date);
    if (!date) return { error: "Укажите дату и время турнира" };
    data.date = date;
  }
  if (create && (!data.title || !data.date)) return { error: "Нужны название и дата турнира" };
  if (typeof b.place === "string") data.place = b.place.trim().slice(0, 200);
  if (typeof b.isActive === "boolean") data.isActive = b.isActive;
  for (const key of TEXT_KEYS) if (typeof b[key] === "string") data[key] = (b[key] as string).slice(0, 3500);
  for (const key of ["chatUrl", "channelUrl"] as const) {
    if (typeof b[key] !== "string") continue;
    const url = (b[key] as string).trim();
    if (url && !isHttpUrl(url)) return { error: "Ссылка на чат или канал должна начинаться с https://" };
    data[key] = url;
  }
  for (const key of ["poster", "qrResident", "qrGuest"] as const) {
    if (b[key] === null || typeof b[key] === "string") data[key] = (b[key] as string | null)?.trim() || null;
  }
  for (const key of ["feeResident", "feeGuest"] as const) {
    if (b[key] === undefined) continue;
    const n = Number(b[key]);
    if (!Number.isInteger(n) || n < 0 || n > 1_000_000) return { error: "Взнос — целое число рублей" };
    data[key] = n;
  }
  return data;
}
