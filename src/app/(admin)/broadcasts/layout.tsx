import { SectionLayout } from "@/components/admin/section-layout";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <SectionLayout section="broadcasts">{children}</SectionLayout>;
}
