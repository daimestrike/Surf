"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { floatingOpen } from "./floating";

/**
 * Модальное окно для форм.
 *
 * Форма редактирования раньше вставлялась в поток страницы сверху: чтобы
 * поправить мероприятие из конца списка, приходилось листать наверх, а после
 * сохранения — искать место, где остановился. Окно открывается поверх страницы,
 * поэтому позиция в списке не теряется.
 *
 * Длинная форма прокручивается внутри окна, шапка с заголовком и крестиком
 * остаётся на месте. Esc и клик по фону закрывают — это берёт на себя Radix,
 * он же возвращает фокус на кнопку, которой окно открыли.
 */
export function Modal({
  open,
  onClose,
  title,
  children,
  width = "md",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  /** md — обычная форма, lg — форма в две колонки */
  /** xl — окно с боковой колонкой, например задача */
  width?: "md" | "lg" | "xl";
}) {
  return (
    <Dialog.Root open={open} onOpenChange={(v) => !v && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="modal-overlay fixed inset-0 z-50 bg-black/25 backdrop-blur-[2px]" />
        <Dialog.Content
          data-float-host=""
          // Esc в открытом календаре или списке закрывает только их, а не всю
          // форму с набранным текстом
          onEscapeKeyDown={e => { if (floatingOpen()) e.preventDefault(); }}
          className={cn(
            "modal-content fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2",
            "w-[calc(100vw-2rem)] max-h-[calc(100vh-3rem)] flex flex-col",
            "rounded-2xl bg-white/95 backdrop-blur-xl border border-white/80",
            "shadow-[0_8px_40px_rgba(0,0,0,0.16)]",
            width === "xl" ? "sm:max-w-5xl" : width === "lg" ? "sm:max-w-3xl" : "sm:max-w-xl"
          )}
        >
          <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-black/[0.06] shrink-0">
            <Dialog.Title className="font-heading font-semibold text-[16px] text-[#111] tracking-[-0.02em]">
              {title}
            </Dialog.Title>
            <Dialog.Close className="w-7 h-7 flex items-center justify-center rounded-full bg-black/6 hover:bg-black/10 transition-colors shrink-0">
              <X className="h-3.5 w-3.5 text-[#545458]" />
            </Dialog.Close>
          </div>

          {/* Прокручивается только содержимое — шапка с заголовком видна всегда */}
          <div className="overflow-y-auto px-5 py-4">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
