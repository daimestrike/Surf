import { requireResident } from "@/lib/mobile/auth";
import { myEvents } from "@/lib/mobile/calendar";
import { handle, ok } from "@/lib/mobile/http";

/** Мои мероприятия — для синхронизации с календарём телефона */
export const GET = handle(async (req: Request) => ok({ events: await myEvents(await requireResident(req)) }));
