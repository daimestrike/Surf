"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSectionAccess } from "./role-context";
import { sectionOfPath, firstSectionHref } from "@/lib/section-access";

export function SectionContent({ children }: { children: React.ReactNode }) {
  const access = useSectionAccess();
  const section = sectionOfPath(usePathname());
  if (section && !access.sections.includes(section)) return <div className="p-8 text-center space-y-3"><h1 className="text-lg font-semibold">Доступ к разделу закрыт</h1><p className="text-sm text-gray-500">Попросите супер-администратора открыть доступ.</p><Link className="text-sm underline" href={firstSectionHref(access.sections)}>К доступным разделам</Link></div>;
  return children;
}
