import { requireResident } from "@/lib/mobile/auth";
import { coffeeJoin, coffeeLeave, coffeeState } from "@/lib/mobile/club";
import { handle, ok, readJson, str } from "@/lib/mobile/http";

export const GET = handle(async (req: Request) => ok(await coffeeState(await requireResident(req))));

/** Участвовать и/или обновить запрос «кого ищу» */
export const PUT = handle(async (req: Request) => {
  const user = await requireResident(req);
  const body = await readJson(req);
  return ok(await coffeeJoin(user, str(body.interest, 500)));
});

export const DELETE = handle(async (req: Request) => ok(await coffeeLeave(await requireResident(req))));
