import { requireResident } from "@/lib/mobile/auth";
import { myGroups } from "@/lib/mobile/club-life";
import { handle, ok } from "@/lib/mobile/http";

/** Группы резидента: состав, куратор, ближайшие встречи мастермайнда */
export const GET = handle(async (req: Request) => ok(await myGroups(await requireResident(req), req)));
