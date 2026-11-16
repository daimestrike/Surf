"use client";

import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Обычный <select> в одежде панели: та же высота, радиус и рамка, что у Input.
 *
 * Radix Select в проекте есть, но в чужом стиле, и им никто не пользуется —
 * по разделам разбросаны нативные селекты с копиями одних и тех же классов.
 * Здесь один вариант на всех. Стрелка своя: системная выглядит по-разному
 * в каждом браузере.
 */
export const NativeSelect = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, children, ...props }, ref) => (
    <span className={cn("relative inline-flex", className)}>
      <select
        ref={ref}
        {...props}
        className={cn(
          "h-9 w-full appearance-none rounded-xl border border-black/10 bg-white/80 pl-3 pr-8 text-[13px] text-[#1d1d1f]",
          "focus:outline-none focus:ring-2 focus:ring-black/12 disabled:opacity-50 disabled:cursor-not-allowed"
        )}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#6e6e73]" />
    </span>
  )
);
NativeSelect.displayName = "NativeSelect";
