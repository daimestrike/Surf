import { SectionLayout } from "@/components/admin/section-layout";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <SectionLayout section="club_groups">{children}</SectionLayout>;
}
