"use client";

import * as React from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { cn } from "@/lib/utils";

/**
 * Выпадающее меню действий.
 *
 * Редкие действия прячутся сюда, чтобы не стоять рядом с главными: в строке
 * списка шесть иконок подряд были главным шумом, а на телефоне сжимали имя
 * до двух букв. Клавиатура и закрытие по Esc и клику мимо — от Radix.
 */
export function Menu({ trigger, children, align = "end" }: {
  trigger: React.ReactNode;
  children: React.ReactNode;
  align?: "start" | "end";
}) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          sideOffset={4}
          className="z-50 min-w-[220px] rounded-xl border border-black/[0.08] bg-white p-1 shadow-[0_4px_12px_rgba(0,0,0,0.08),0_16px_40px_rgba(0,0,0,0.10)]"
        >
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function MenuItem({ icon: Icon, children, onSelect, danger = false, hint }: {
  icon?: React.ElementType;
  children: React.ReactNode;
  onSelect: () => void;
  danger?: boolean;
  /** Мелкая подпись под пунктом — что именно произойдёт */
  hint?: string;
}) {
  return (
    <DropdownMenu.Item
      onSelect={onSelect}
      className={cn(
        "flex cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 text-[12.5px] outline-none select-none",
        danger ? "text-red-600 data-[highlighted]:bg-red-50" : "text-[#1d1d1f] data-[highlighted]:bg-black/[0.05]",
      )}
    >
      {Icon && <Icon className={cn("mt-px h-3.5 w-3.5 shrink-0", danger ? "text-red-500" : "text-[#8e8e93]")} />}
      <span className="min-w-0">
        <span className="block">{children}</span>
        {hint && <span className="block text-[10.5px] text-[#aeaeb2] leading-snug mt-0.5">{hint}</span>}
      </span>
    </DropdownMenu.Item>
  );
}

export function MenuSeparator() {
  return <DropdownMenu.Separator className="my-1 h-px bg-black/[0.06]" />;
}
