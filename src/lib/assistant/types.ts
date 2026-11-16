import type { z } from "zod";
import type { Classification } from "./classifier";

/** Кто спрашивает. Права те же, что у страниц: ассистент не даёт больше, чем панель */
export interface Who {
  id: string;
  email: string;
  role: string;
  name: string;
  superAdmin: boolean;
  analytics: boolean;
  sections: import("@/lib/section-access").SectionKey[];
}

/** Поле карточки подтверждения — сотрудник может поправить его перед выполнением */
export interface Field {
  key: string;
  label: string;
  type: "text" | "textarea" | "date" | "datetime" | "number" | "select" | "checkbox";
  options?: Array<{ value: string; label: string }>;
  required?: boolean;
  hint?: string;
}

/** Куда перейти в панели: раздел или карточка поверх страницы */
export type Nav =
  | { href: string; label: string }
  | { card: { kind: "lead" | "user"; id: string }; label: string };

interface Base<S extends z.ZodType> {
  name: string;
  /** Разделы, для которых инструмент даётся модели; core — всегда */
  sections: string[] | "core";
  /** Что делает — одной строкой для модели */
  about: string;
  /** Аргументы для модели: коротко, с типами и форматами */
  args: string;
  schema: S;
  /** Причина отказа, если этому сотруднику инструмент недоступен */
  deny?: (who: Who) => string | null;
}

export interface ReadTool<S extends z.ZodType = z.ZodType> extends Base<S> {
  kind: "read";
  run: (args: z.infer<S>, who: Who) => Promise<unknown>;
}

export interface NavTool<S extends z.ZodType = z.ZodType> extends Base<S> {
  kind: "nav";
  resolve: (args: z.infer<S>, who: Who) => Promise<Nav>;
}

/** Проверенное действие: что покажем на карточке и с какими значениями выполним */
export interface Prepared {
  title: string;
  /** Неизменяемый контекст: «Резидент: Иван Петров» */
  facts: Array<{ label: string; value: string }>;
  /** Значения для полей карточки и для выполнения */
  values: Record<string, unknown>;
  /** Не мешает выполнить, но сотрудник должен увидеть */
  warnings: string[];
  /** Действие уходит наружу — резиденту в Telegram */
  outward?: string;
  /**
   * Почему это нельзя сделать без человека, даже на автопилоте: возможный дубль,
   * отказ, выход из клуба, подтверждение оплаты, много людей сразу
   */
  confirm?: string[];
  confirmLabel: string;
}

export interface ExecResult {
  ok: boolean;
  message: string;
  /** Куда перейти, чтобы увидеть результат */
  open?: Nav;
  /** Что запомнить ассистенту на следующий ход */
  memo?: string;
  /** Чем откатить: передаётся обратно в undo того же инструмента */
  undo?: Record<string, unknown>;
}

export interface WriteTool<S extends z.ZodType = z.ZodType> extends Base<S> {
  kind: "write";
  fields: (who: Who) => Promise<Field[]> | Field[];
  /** Проверка и нормализация. Ошибка — строка: её увидят и модель, и сотрудник */
  prepare: (args: z.infer<S>, who: Who) => Promise<Prepared | string>;
  exec: (values: Record<string, unknown>, who: Who) => Promise<ExecResult>;
  /** Откат сделанного — по кнопке «Отменить» под выполненным действием */
  undo?: (data: Record<string, unknown>, who: Who) => Promise<ExecResult>;
}

export type Tool = ReadTool | NavTool | WriteTool;

// ── Что уходит в браузер ─────────────────────────────────────────────────────

export interface Proposal extends Prepared {
  id: string;
  tool: string;
  fields: Field[];
  /** Уже выполнено автопилотом — карточка показывает итог и «Отменить» */
  done?: ExecResult;
}

export interface Step {
  tool: string;
  label: string;
  ok: boolean;
}

export interface AssistantReply {
  reply: string;
  classification: Classification;
  /** Переходы выполняются сразу, без подтверждения */
  navigate: Nav[];
  /** Изменения — только по кнопке сотрудника */
  proposals: Proposal[];
  steps: Step[];
  /** Короткая выжимка найденного с id — вернётся следующим ходом */
  memo: string;
  /** Варианты следующего шага, кнопками под ответом */
  suggestions: string[];
  /** Ответил классификатор сам, без большой модели */
  fast: boolean;
  /**
   * Что осталось сделать после подтверждений сотрудника. Когда он ответит на
   * все карточки, окно само продолжит работу с этого места
   */
  next?: string;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
  memo?: string;
}

// ── Объявление инструментов с выводом типов аргументов из схемы ──────────────

export const read = <S extends z.ZodType>(t: Omit<ReadTool<S>, "kind">): ReadTool<S> => ({ kind: "read", ...t });
export const nav = <S extends z.ZodType>(t: Omit<NavTool<S>, "kind">): NavTool<S> => ({ kind: "nav", ...t });
export const write = <S extends z.ZodType>(t: Omit<WriteTool<S>, "kind">): WriteTool<S> => ({ kind: "write", ...t });
