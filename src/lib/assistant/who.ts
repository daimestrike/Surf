import { getSession } from "@/lib/auth";
import { adminNameOf } from "@/lib/admin-name";
import type { Who } from "./types";

/** Кто спрашивает ассистента: права берём те же, что у панели */
export async function whoIs(session: { id: string; email: string; role: string }): Promise<Who> {
  const current = await getSession();
  return {
    id: session.id, email: session.email, role: session.role,
    name: await adminNameOf(session),
    superAdmin: current?.role === "super_admin",
    analytics: current?.sections.includes("analytics") ?? false,
    sections: current?.sections ?? [],
  };
}
