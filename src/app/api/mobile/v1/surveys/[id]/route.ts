import { requireResident } from "@/lib/mobile/auth";
import { submitSurvey, surveyDetail } from "@/lib/mobile/surveys";
import { handle, ok, readJson } from "@/lib/mobile/http";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handle(async (req: Request, { params }: Ctx) => {
  const user = await requireResident(req);
  return ok(await surveyDetail(user, (await params).id));
});

/** Ответы разом: [{ questionId, options: [номера вариантов], text }] */
export const POST = handle(async (req: Request, { params }: Ctx) => {
  const user = await requireResident(req);
  const body = await readJson(req);
  return ok(await submitSurvey(user, (await params).id, body.answers));
});
