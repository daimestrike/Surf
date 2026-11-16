"use client";

import { usePathname } from "next/navigation";
import { navItemFor } from "@/components/admin/sidebar";

/**
 * Иконка раздела перед заголовком страницы. Раньше она была у пяти страниц
 * из двадцати, каждая своего размера; теперь у всех одна — из меню слева.
 */
export function PageIcon() {
  const item = navItemFor(usePathname());
  if (!item) return null;
  const Icon = item.icon;
  return (
    <span className="page-icon" aria-hidden="true">
      <Icon className="h-4 w-4" />
    </span>
  );
}
