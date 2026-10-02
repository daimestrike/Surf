import { prisma } from "./prisma";

/** Имя сотрудника для журналов: в сессии его нет, только id */
export async function adminNameOf(session: { id: string; email: string } | null): Promise<string> {
  if (!session) return "";
  const a = await prisma.admin.findUnique({ where: { id: session.id }, select: { name: true } });
  return a?.name ?? session.email;
}
