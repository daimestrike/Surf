"use client";

import { useEffect, useRef } from "react";

/**
 * Переход по ссылке к конкретной карточке в длинном списке: ?event=<id>,
 * ?group=<id>. Когда данные загрузились (ready), прокручиваем к элементу
 * с data-focus="<id>" и коротко подсвечиваем — глаз сразу находит, куда
 * привёл поиск. Параметр убираем из адреса, чтобы перезагрузка не прыгала.
 */
export function useFocusTarget(param: string, ready: boolean, onFound?: (id: string) => void) {
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current) return;
    const url = new URL(window.location.href);
    const id = url.searchParams.get(param);
    if (!id) { done.current = true; return; }
    onFound?.(id);
    // Кадр на отрисовку того, что раскрыли в onFound
    const t = setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[data-focus="${CSS.escape(id)}"]`);
      done.current = true;
      url.searchParams.delete(param);
      window.history.replaceState(null, "", url.pathname + url.search);
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("focus-flash");
      setTimeout(() => el.classList.remove("focus-flash"), 2400);
    }, 120);
    return () => clearTimeout(t);
  }, [param, ready, onFound]);
}
