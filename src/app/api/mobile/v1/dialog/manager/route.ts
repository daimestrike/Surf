import { requireResident } from "@/lib/mobile/auth";
import { callManager } from "@/lib/mobile/club";
import { handle, ok } from "@/lib/mobile/http";

export const POST = handle(async (req: Request) => ok(await callManager(await requireResident(req))));
