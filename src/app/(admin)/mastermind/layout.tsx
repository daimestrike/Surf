import { SectionLayout } from "@/components/admin/section-layout";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <SectionLayout section="mastermind">{children}</SectionLayout>;
}
