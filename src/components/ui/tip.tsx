"use client";

/**
 * Подсказка при наведении.
 *
 * Родной `title` браузера появляется примерно через секунду, выглядит системно
 * и не читается на тёмном фоне — а у нас панель почти целиком из иконок без
 * подписей, и по ним надо понимать, что произойдёт при нажатии.
 *
 * Сделано на CSS: ни состояния, ни перерисовок — в списке из полусотни карточек
 * это заметно.
 */
export function Tip({
  text,
  children,
  side = "top",
}: {
  text: string;
  children: React.ReactNode;
  /** Снизу — когда кнопка стоит у верхней кромки экрана и подсказка не поместится сверху */
  side?: "top" | "bottom";
}) {
  return (
    <span className="relative inline-flex group/tip">
      {children}
      <span
        role="tooltip"
        className={`pointer-events-none absolute left-1/2 -translate-x-1/2 z-30 whitespace-nowrap
          rounded-lg bg-[#1d1d1f] px-2 py-1 text-[11px] font-medium text-white
          opacity-0 translate-y-0.5 transition-all duration-150
          group-hover/tip:opacity-100 group-hover/tip:translate-y-0
          group-focus-within/tip:opacity-100 group-focus-within/tip:translate-y-0
          ${side === "top" ? "bottom-full mb-1.5" : "top-full mt-1.5"}`}
      >
        {text}
      </span>
    </span>
  );
}
