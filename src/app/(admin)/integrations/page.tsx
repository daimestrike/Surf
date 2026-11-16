import { getSession } from "@/lib/auth";
import { NoAccess } from "@/components/admin/no-access";
import { IntegrationsPanel } from "@/components/admin/integrations-panel";

/** Интеграции показывают деньги в сделках — только супер-админу, как и «Счета и оплаты» */
export default async function IntegrationsPage() {
  const session = await getSession();
  if (session?.role !== "super_admin") return <NoAccess title="Раздел «Интеграции» доступен супер-администратору" hint="Если он нужен вам для работы — попросите супер-админа" />;
  return <IntegrationsPanel />;
}
