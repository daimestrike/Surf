import { denyUnlessSection } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { createMastermind, mastermindInclude } from "@/lib/mastermind";
import { mastermindError, mastermindSession } from "@/lib/mastermind-api";
import { readFinanceBody } from "@/lib/finance/api";

export async function GET() {
  const sectionDenied = await denyUnlessSection("mastermind");
  if (sectionDenied) return sectionDenied;
  try {
    const session = await mastermindSession();
    const [meetings, groups, residents] = await Promise.all([
      prisma.mastermindMeeting.findMany({ orderBy: { date: "asc" }, include: mastermindInclude }),
      prisma.clubGroup.findMany({ orderBy: [{ order: "asc" }, { name: "asc" }], select: {
        id: true, name: true, kind: true, isActive: true, memberships: { where: { to: null,
          user: { isStaff: false, isDuplicate: false, stage: { not: "left" }, status: "active" } },
          select: { user: { select: { id: true, firstName: true, lastName: true } } } },
      } }),
      // Кого можно пригласить гостем из другой группы — все действующие резиденты
      prisma.user.findMany({ where: { isStaff: false, isDuplicate: false, stage: { not: "left" }, status: "active" },
        orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
        select: { id: true, firstName: true, lastName: true, username: true, phone: true, bizField: true } }),
    ]);
    return Response.json({ meetings, groups, residents, canManagePayments: session.role === "super_admin" });
  } catch (error) { return mastermindError(error); }
}

export async function POST(request: Request) {
  const sectionDenied = await denyUnlessSection("mastermind");
  if (sectionDenied) return sectionDenied;
  try {
    await mastermindSession();
    return Response.json(await createMastermind(await readFinanceBody(request)), { status: 201 });
  } catch (error) { return mastermindError(error); }
}
