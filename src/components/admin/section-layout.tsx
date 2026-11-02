import { getSession } from "@/lib/auth";
import { SECTIONS, firstSectionHref, type SectionKey } from "@/lib/section-access";
import Link from "next/link";

export async function SectionLayout({ section, children }: { section: SectionKey; children: React.ReactNode }) {
  const session = await getSession();
  if (session?.sections.includes(section)) return children;
  const label = SECTIONS.find(s => s.key === section)?.label;
  return <div className="p-8 text-center space-y-3">
    <h1 className="text-lg font-semibold">Нет доступа к разделу «{label}»</h1>
    <p className="text-sm text-gray-500">Доступ открывает супер-администратор в разделе «Администраторы».</p>
    <Link className="text-sm underline" href={firstSectionHref(session?.sections ?? [])}>К доступным разделам</Link>
  </div>;
}
