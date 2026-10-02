import { useState } from "react";

/** Что доска получает от /api/pipeline. Формы карточек — общие для заявки и резидента */

export interface Column {
  key: string;
  label: string;
  hint: string;
  side: "lead" | "user";
  stages: string[];
  dropTo: string | null;
  tone: string;
  terminal?: boolean;
}

export interface Ref { id: string; name: string }

export interface BoardCard {
  kind: "lead" | "user";
  id: string;
  column: string;
  stage: string;
  stageChangedAt: string;
  name: string;
  username: string | null;
  phone: string | null;
  tariff: { id: string; title: string; price?: number } | null;
  assignee: Ref | null;
  group: { id: string; name: string; kind?: string } | null;
  /** Все текущие группы резидента; у заявки остаётся одна целевая group. */
  groups?: Array<{ id: string; name: string; kind?: string }>;
  tasks: { open: number; nextDue: string | null } | null;
  createdAt: string;
  // заявка
  meetingAt?: string | null;
  verified?: string;
  legalType?: string | null;
  request?: string | null;
  city?: string | null;
  contractSentAt?: string | null;
  invoiceSentAt?: string | null;
  proofFile?: string | null;
  rejectReason?: string | null;
  // резидент
  paidUntil?: string | null;
  membership?: "none" | "active" | "expiring" | "expired";
  daysLeft?: number | null;
  onboardingUntil?: string | null;
  bizField?: string | null;
  telegramId?: string | null;
  leftReason?: string | null;
}

export interface Group {
  id: string; name: string; kind: string; city: string; curator: Ref | null;
  _count: { memberships: number };
}

/** Сотрудник клуба (User.isStaff) — ответственный или куратор. Ключ `admins` в ответе исторический */
export interface Admin { id: string; name: string; telegramId: string | null }
export interface Reason { id: string; scope: string; label: string }

export interface Board {
  columns: Column[];
  cards: BoardCard[];
  groups: Group[];
  admins: Admin[];
  reasons: Reason[];
}

export const GROUP_KINDS: Record<string, string> = { mastermind: "Мастермайнд", city: "Городская", special: "Особая" };

export function ago(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "сегодня";
  if (days === 1) return "1 день";
  if (days < 5) return `${days} дня`;
  if (days < 30) return `${days} дней`;
  const m = Math.floor(days / 30);
  return m === 1 ? "1 мес." : `${m} мес.`;
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Moscow" });
}

/** Момент рендера — один на компонент, чтобы не звать Date.now() в разметке */
export function useNow(): number {
  return useState(() => Date.now())[0];
}

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase() ?? "").join("");

export async function reasonOf(res: Response): Promise<string> {
  try { const d = await res.json(); return d.error ?? res.statusText; } catch { return res.statusText; }
}
