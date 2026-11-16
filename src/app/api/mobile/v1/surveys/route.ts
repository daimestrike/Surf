import { requireResident } from "@/lib/mobile/auth";
import { listSurveys } from "@/lib/mobile/surveys";
import { handle, ok } from "@/lib/mobile/http";

/** Открытые опросы клуба для этого резидента — те же, что рассылает бот */
export const GET = handle(async (req: Request) => ok({ surveys: await listSurveys(await requireResident(req)) }));
