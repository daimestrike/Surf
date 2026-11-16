"use client";

import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, Info, TriangleAlert, X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Уведомления и подтверждения в стиле панели.
 *
 * Раньше панель говорила с сотрудником системными окнами браузера —
 * alert() и confirm(): серое окно «localhost сообщает…», которое
 * перекрывает всё, не похоже на панель и на телефоне выглядит как сбой.
 *
 * notify(текст) — плашка внизу экрана, гаснет сама. ask(вопрос) — окно
 * подтверждения, возвращает Promise<boolean>, поэтому вызывается так же
 * просто: if (!(await ask("Удалить?"))) return;
 *
 * Функции вызываются откуда угодно, без хуков: хост в макете регистрирует
 * себя при монтировании. Если хоста на странице нет (вход, публичные
 * страницы), работают обычные окна браузера — ничего не теряется.
 */

type Tone = "info" | "success" | "error";
interface Toast { id: number; text: string; tone: Tone; action?: { label: string; run: () => void }; ms?: number }
interface Question { title: string; body: string; confirm: string; danger: boolean; resolve: (ok: boolean) => void }

let host: { push: (t: Omit<Toast, "id">) => number; drop: (id: number) => void; ask: (q: Omit<Question, "resolve">) => Promise<boolean> } | null = null;

const ERROR = /не удалось|не получилось|ошибк|нельзя|не найден|недоступ|закрыт|нет прав|неверн|не хватает|не отправ|не сохран|HTTP \d|failed|error/i;
const SUCCESS = /сохранен|готово|отправлен|скопирован|добавлен|удал[её]н|создан|обновлен|продлен|записан|выставлен/i;
/** Тон по смыслу текста: почти все старые alert() были об ошибках, но не все */
const toneOf = (text: string): Tone => (ERROR.test(text) ? "error" : SUCCESS.test(text) ? "success" : "info");

/** Плашка внизу экрана. Тон угадывается по тексту, можно задать явно */
export function notify(message: unknown, tone?: Tone): void {
  const text = String(message ?? "").trim();
  if (!text) return;
  if (host) host.push({ text, tone: tone ?? toneOf(text) });
  else if (typeof window !== "undefined") window.alert(text);
}

const DANGER = /^(удалить|убрать|отключить|отменить|архивировать|снять|выключить|стереть)/i;

/**
 * Подтверждение действия. Вопрос до первого «?» — заголовок, остальное —
 * пояснение. Кнопка называется глаголом из вопроса («Удалить», «Отправить»),
 * а не безликим «ОК»: видно, что именно сейчас произойдёт.
 */
export function ask(message: string, opts: { confirm?: string; danger?: boolean } = {}): Promise<boolean> {
  const text = message.trim();
  if (!host) return Promise.resolve(typeof window !== "undefined" && window.confirm(text));
  const q = text.indexOf("?");
  const title = q > 0 && q < 160 ? text.slice(0, q + 1) : text;
  const body = q > 0 && q < 160 ? text.slice(q + 1).trim() : "";
  const verb = /^([А-ЯЁа-яё]+ть)(?=[\s?,.!«]|$)/.exec(title)?.[1];
  return host.ask({
    title, body,
    confirm: opts.confirm ?? (verb ? verb[0].toUpperCase() + verb.slice(1).toLowerCase() : "Подтвердить"),
    danger: opts.danger ?? DANGER.test(title),
  });
}

/** Сколько секунд есть, чтобы передумать */
const UNDO_MS = 7000;

interface Pending { commit: () => Promise<void>; flush: () => void; timer: ReturnType<typeof setTimeout> }
const pending = new Map<number, Pending>();
let seqUndo = 0;

/**
 * Удаление с возможностью вернуть — вместо окна «Вы уверены?».
 *
 * Подтверждение на каждую мелочь приучает жать «Да» не читая, а настоящая
 * ошибка всё равно случается. Здесь наоборот: строка сразу исчезает
 * (hide), на сервер запрос уходит через 7 секунд, а до этого на плашке есть
 * «Вернуть» — тогда ничего не отправляется и список перечитывается (restore).
 *
 * Запрос описан данными (url, method), а не функцией: если человек закроет
 * вкладку раньше, отложенное удаление уходит сразу с keepalive и не теряется.
 * Переходы внутри панели вкладку не закрывают — таймер доживает сам.
 */
export function undoable(message: string, opts: {
  url: string; method?: string; body?: unknown;
  hide?: () => void; restore: () => void; done?: () => void;
}): void {
  const { url, method = "DELETE", body, hide, restore, done } = opts;
  const init = (keepalive: boolean): RequestInit => ({
    method, keepalive,
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  hide?.();
  const key = ++seqUndo;
  let toastId = 0;
  const commit = async () => {
    pending.delete(key);
    try {
      const res = await fetch(url, init(false));
      if (!res.ok) {
        let reason = `HTTP ${res.status}`;
        try { reason = (await res.json())?.error || reason; } catch { /* не JSON */ }
        notify(`Не удалось удалить\n\n${reason}`, "error");
        restore();
        return;
      }
      done?.();
    } catch {
      notify("Не удалось удалить — нет связи с сервером", "error");
      restore();
    }
  };
  const timer = setTimeout(commit, UNDO_MS);
  pending.set(key, { commit, timer, flush: () => { clearTimeout(timer); pending.delete(key); void fetch(url, init(true)); } });
  const undo = () => {
    const p = pending.get(key);
    if (!p) return;
    clearTimeout(p.timer);
    pending.delete(key);
    host?.drop(toastId);
    restore();
  };
  if (host) toastId = host.push({ text: message, tone: "info", action: { label: "Вернуть", run: undo }, ms: UNDO_MS });
  else void commit(); // хоста нет — просто удаляем, как раньше после подтверждения
}

if (typeof window !== "undefined") {
  // Вкладку закрывают в течение 7 секунд — отложенные удаления уходят сразу
  window.addEventListener("pagehide", () => { for (const p of [...pending.values()]) p.flush(); });
}

const ICON = { info: Info, success: Check, error: TriangleAlert } as const;

export function FeedbackHost() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [question, setQuestion] = useState<Question | null>(null);
  const seq = useRef(0);
  const current = useRef<Question | null>(null);

  useEffect(() => {
    host = {
      push: t => {
        const id = ++seq.current;
        // Не больше трёх сразу: при серии ошибок экран не должен зарасти плашками.
        // Плашки с «Вернуть» одинаковым текстом не склеиваем — у каждой своё действие
        setToasts(list => [...list.filter(x => x.action || x.text !== t.text), { ...t, id }].slice(-3));
        setTimeout(() => setToasts(list => list.filter(x => x.id !== id)), t.ms ?? (t.tone === "error" ? 8000 : 4500));
        return id;
      },
      drop: id => setToasts(list => list.filter(x => x.id !== id)),
      ask: q => new Promise<boolean>(resolve => {
        // Новый вопрос поверх старого: старый считаем отменённым
        current.current?.resolve(false);
        const next = { ...q, resolve };
        current.current = next;
        setQuestion(next);
      }),
    };
    return () => { host = null; };
  }, []);

  const answer = (ok: boolean) => {
    current.current?.resolve(ok);
    current.current = null;
    setQuestion(null);
  };

  return (
    <>
      <Dialog.Root open={!!question} onOpenChange={open => { if (!open) answer(false); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="modal-overlay fixed inset-0 z-[90] bg-black/25 backdrop-blur-[2px]" />
          <Dialog.Content
            role="alertdialog"
            aria-describedby={question?.body ? "ask-body" : undefined}
            // Для опасного действия фокус на «Отмене»: случайный Enter ничего не удалит
            onOpenAutoFocus={e => { if (question?.danger) { e.preventDefault(); document.getElementById("ask-cancel")?.focus(); } }}
            className="modal-content fixed left-1/2 top-1/2 z-[90] -translate-x-1/2 -translate-y-1/2 w-[calc(100vw-2rem)] sm:max-w-[420px] rounded-2xl bg-white border border-white/80 shadow-[0_12px_48px_rgba(0,0,0,0.2)] p-5"
          >
            <div className="flex items-start gap-3">
              {question?.danger && (
                <div className="w-9 h-9 rounded-full bg-red-50 flex items-center justify-center shrink-0">
                  <TriangleAlert className="h-4.5 w-4.5 text-red-600" />
                </div>
              )}
              <div className="min-w-0 flex-1 pt-0.5">
                <Dialog.Title className="font-heading font-semibold text-[15px] leading-snug text-[#111] tracking-[-0.01em]">
                  {question?.title}
                </Dialog.Title>
                {question?.body && (
                  <Dialog.Description id="ask-body" className="mt-1.5 text-[13px] leading-relaxed text-[#545458] whitespace-pre-line">
                    {question.body}
                  </Dialog.Description>
                )}
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                id="ask-cancel"
                type="button"
                onClick={() => answer(false)}
                className="h-9 px-4 rounded-xl text-[13px] font-medium text-[#3f3f44] bg-black/[0.05] hover:bg-black/[0.09] transition-colors"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={() => answer(true)}
                className={cn(
                  "h-9 px-4 rounded-xl text-[13px] font-semibold text-white transition-colors",
                  question?.danger ? "bg-red-600 hover:bg-red-700" : "bg-[#111] hover:bg-black",
                )}
              >
                {question?.confirm}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Плашки — над нижним краем; на телефоне не закрывают нижнюю навигацию */}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-5 z-[100] flex flex-col items-center gap-2 px-4">
        {toasts.map(t => {
          const Icon = ICON[t.tone];
          return (
            <div
              key={t.id}
              role={t.tone === "error" ? "alert" : "status"}
              className="toast-in pointer-events-auto flex max-w-[min(520px,100%)] items-start gap-2.5 rounded-2xl bg-[#1d1d1f] px-4 py-2.5 text-[13px] leading-snug text-white shadow-[0_10px_30px_rgba(0,0,0,0.25)]"
            >
              <Icon className={cn("h-4 w-4 shrink-0 mt-px", t.tone === "error" ? "text-red-400" : t.tone === "success" ? "text-emerald-400" : "text-white/60")} />
              <span className="min-w-0 whitespace-pre-line break-words">{t.text}</span>
              {t.action && (
                <button
                  type="button"
                  onClick={() => { t.action!.run(); setToasts(list => list.filter(x => x.id !== t.id)); }}
                  className="-my-0.5 ml-1 shrink-0 rounded-lg bg-white/15 px-2.5 py-0.5 text-[12px] font-semibold text-white hover:bg-white/25"
                >
                  {t.action.label}
                </button>
              )}
              <button
                type="button"
                aria-label="Закрыть"
                onClick={() => setToasts(list => list.filter(x => x.id !== t.id))}
                className="-mr-1 ml-1 shrink-0 rounded-full p-0.5 text-white/50 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </>
  );
}
