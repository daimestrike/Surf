"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

/**
 * Выпадающее окно, которое не обрезается.
 *
 * Календарь, выбор резидента и подсказки по @ раньше были `absolute` внутри
 * поля. В модальном окне тело прокручивается само (overflow-y-auto), и всё,
 * что вылезает за его край, обрезалось: календарь у низа формы открывался
 * наполовину. А внутри карточек `.surface` (backdrop-filter) z-index не
 * выходит за карточку — окно уходило под соседние блоки.
 *
 * Здесь окно выносится наверх:
 * - внутри модалки — в само окно (`[data-float-host]`), а не в body: иначе
 *   Radix Dialog считает клик по календарю «кликом мимо» и закрывает форму,
 *   и фокус из него не выпускает;
 * - вне модалки — в body.
 * Положение считается от поля каждый кадр, пока окно открыто: прокрутка,
 * изменение размеров и растущий список не сбивают его. Если снизу места
 * меньше, чем нужно, а сверху больше — окно открывается вверх.
 */

const EDGE = 8;

/** Есть ли сейчас открытое выпадающее окно — модалка не закрывается по Esc, пока оно открыто */
export const floatingOpen = () => typeof document !== "undefined" && !!document.querySelector("[data-floating]");

export function Floating({
  anchor, floatRef, children, className, style, width, maxHeight = 640, gap = 6,
}: {
  /** Поле, под которым открывается окно */
  anchor: RefObject<HTMLElement | null>;
  /** Сам элемент окна — чтобы «клик мимо» не срабатывал на клик внутри него */
  floatRef?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  /** Ширина в px. Без неё — по ширине поля */
  width?: number;
  maxHeight?: number;
  gap?: number;
}) {
  // Окно рендерится только открытым, а поле к этому моменту уже на странице —
  // контейнер можно найти сразу
  const [host] = useState<HTMLElement | null>(() =>
    typeof document === "undefined" ? null : anchor.current?.closest<HTMLElement>("[data-float-host]") ?? document.body
  );
  const el = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!host) return;
    let last = "";
    let raf = 0;

    const place = () => {
      const a = anchor.current, f = el.current;
      if (!a || !f) return;
      const r = a.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight;
      const w = Math.min(width ?? r.width, vw - EDGE * 2);
      const below = vh - r.bottom - gap - EDGE;
      const above = r.top - gap - EDGE;
      const natural = Math.min(f.scrollHeight, maxHeight);
      const up = natural > below && above > below;
      const room = Math.max(120, Math.min(maxHeight, up ? above : below));
      const h = Math.min(natural, room);

      let left = Math.min(Math.max(EDGE, r.left), vw - w - EDGE);
      let top = up ? r.top - gap - h : r.bottom + gap;
      // Внутри модалки координаты — от её угла: у окна transform, и fixed
      // внутри него считается от него, а не от экрана
      if (host !== document.body) {
        const c = host.getBoundingClientRect();
        left -= c.left + host.clientLeft;
        top -= c.top + host.clientTop;
      }

      const key = `${left}|${top}|${w}|${room}|${up}`;
      if (key === last) return;
      last = key;
      f.style.left = `${left}px`;
      f.style.top = `${top}px`;
      f.style.width = `${w}px`;
      f.style.maxHeight = `${room}px`;
      f.style.visibility = "visible";
      f.dataset.side = up ? "top" : "bottom";
    };

    const tick = () => { place(); raf = requestAnimationFrame(tick); };
    place();
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [host, anchor, width, maxHeight, gap]);

  if (!host) return null;
  return createPortal(
    <div
      data-floating=""
      ref={node => { el.current = node; if (floatRef) floatRef.current = node; }}
      className={className}
      style={{
        position: host === document.body ? "fixed" : "absolute",
        left: 0, top: 0, visibility: "hidden", overflowY: "auto", zIndex: 60,
        ...style,
      }}
    >
      {children}
    </div>,
    host
  );
}
