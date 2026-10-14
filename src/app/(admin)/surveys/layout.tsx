import { getSession } from "@/lib/auth";
import { NoAccess } from "@/components/admin/no-access";

/** Опросы — раздел супер-админа: он создаёт, отправляет и смотрит ответы */
export default async function Layout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (session?.role === "super_admin") return children;
  return <NoAccess title="Раздел «Опросы» доступен супер-администратору" hint="Если он нужен вам для работы — попросите супер-админа" />;
}
