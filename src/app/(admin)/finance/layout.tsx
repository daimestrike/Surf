import { getSession } from "@/lib/auth";
import { NoAccess } from "@/components/admin/no-access";

/**
 * Раздел «Счета и оплаты» — только супер-админу. Страница клиентская, поэтому проверка
 * здесь: по прямой ссылке ассистент увидит объяснение, а данные ему не
 * отдаст и сам API
 */
export default async function Layout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (session?.role === "super_admin") return children;
  return <NoAccess title="Раздел «Счета и оплаты» доступен супер-администратору" hint="Если он нужен вам для работы — попросите супер-админа" />;
}
