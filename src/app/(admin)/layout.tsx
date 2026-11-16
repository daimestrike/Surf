import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { Sidebar, MobileTopBar } from "@/components/admin/sidebar";
import { MusicProvider } from "@/components/admin/music-context";
import { NotificationsProvider } from "@/components/admin/notifications";
import { MainContainer } from "@/components/admin/main-container";
import { CardProvider } from "@/components/admin/pipeline/card-provider";
import { WhatsNew } from "@/components/admin/whats-new";
import { RoleProvider } from "@/components/admin/role-context";
import { SectionContent } from "@/components/admin/section-content";
import { Assistant } from "@/components/admin/assistant/assistant";
import { FeedbackHost } from "@/components/ui/feedback";
import { CommandPalette } from "@/components/admin/command-palette";
import { AppShare } from "@/components/admin/app-share";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session) redirect("/login");

  return (
    <RoleProvider role={session.role} sections={session.sections}>
      <NotificationsProvider>
        <MusicProvider>
          <div className="app-bg flex h-screen overflow-hidden">
            <WhatsNew />
            {/* Уведомления и подтверждения вместо системных окон браузера */}
            <FeedbackHost />
            <Sidebar />
            <MobileTopBar />
            <div className="flex-1 flex flex-col overflow-hidden">
              <main className="flex-1 overflow-y-auto pt-12 lg:pt-0">
                <CardProvider>
                  <MainContainer><SectionContent>{children}</SectionContent></MainContainer>
                  {/* Внутри карточек: ассистент открывает их сам */}
                  <Assistant />
                  {/* Поиск Ctrl+K — тоже внутри: резидента и заявку открывает боковой карточкой */}
                  <CommandPalette />
                  <AppShare />
                </CardProvider>
              </main>
            </div>
          </div>
        </MusicProvider>
      </NotificationsProvider>
    </RoleProvider>
  );
}
