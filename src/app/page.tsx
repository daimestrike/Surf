import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { firstSectionHref } from "@/lib/section-access";

export default async function HomePage() {
  const session = await getSession();
  if (session) redirect(firstSectionHref(session.sections));
  redirect("/login");
}
