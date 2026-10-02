"use client";

import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

/**
 * Обёртка содержимого страницы. Все разделы живут в узкой колонке, а доске
 * воронки и составам групп нужна вся ширина, чтобы имена оставались читаемыми.
 */
export function MainContainer({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const wide = path.startsWith("/pipeline") || path.startsWith("/club-groups") || path.startsWith("/mastermind");
  return <div className={cn("p-5 lg:p-6 mx-auto", wide ? "max-w-none" : "max-w-5xl")}>{children}</div>;
}
