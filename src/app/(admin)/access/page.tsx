import Link from "next/link";
import { getSession } from "@/lib/auth";
import { firstSectionHref } from "@/lib/section-access";
import { redirect } from "next/navigation";

export default async function AccessPage() {
  const session = await getSession();
  if (session?.sections.length) redirect(firstSectionHref(session.sections));
  return <div className="p-8 text-center space-y-3"><h1 className="text-lg font-semibold">Нет доступных разделов</h1><p className="text-sm text-gray-500">Попросите супер-администратора открыть нужные разделы.</p><Link href="/" className="text-sm underline">Проверить доступ</Link></div>;
}
