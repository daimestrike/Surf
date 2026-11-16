import { redirect } from "next/navigation";
import { getSession, canSeeAnalytics } from "@/lib/auth";
import { Sidebar, MobileTopBar } from "@/components/admin/sidebar";
import { MusicProvider } from "@/components/admin/music-context";
import { NotificationsProvider } from "@/components/admin/notifications";
import { MainContainer } from "@/components/admin/main-container";
import { CardProvider } from "@/components/admin/pipeline/card-provider";
import { WhatsNew } from "@/components/admin/whats-new";
import { RoleProvider } from "@/components/admin/role-context";
import { Assistant } from "@/components/admin/assistant/assistant";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session) redirect("/login");
  const analytics = await canSeeAnalytics(session);

  return (
    <NotificationsProvider>
    <MusicProvider>
      <div className="app-bg flex h-screen overflow-hidden">
        {/* Один раз после обновления — что изменилось и зачем */}
        <WhatsNew />
        <Sidebar role={session.role} analytics={analytics} />
        <MobileTopBar role={session.role} analytics={analytics} />
        <div className="flex-1 flex flex-col overflow-hidden">
          <main className="flex-1 overflow-y-auto pt-12 lg:pt-0">
            <RoleProvider role={session.role}>
              <CardProvider>
                <MainContainer>{children}</MainContainer>
                {/* ИИ-ассистент: внутри карточек — он открывает их сам */}
                <Assistant />
              </CardProvider>
            </RoleProvider>
          </main>
        </div>
      </div>
    </MusicProvider>
    </NotificationsProvider>
  );
}
