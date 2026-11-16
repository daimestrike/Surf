import { requireResident } from "@/lib/mobile/auth";
import { feed } from "@/lib/mobile/club";
import { handle, ok } from "@/lib/mobile/http";

/** Рассылки, которые резиденту уже доставил бот — лента «Новости» */
export const GET = handle(async (req: Request) => ok({ items: await feed(await requireResident(req)) }));
