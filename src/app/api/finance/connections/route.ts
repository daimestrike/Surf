import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { financeSession, financeResponseError, readFinanceBody } from "@/lib/finance/api";
import { configurationStatus, isBankProvider, FINANCE_PROVIDERS } from "@/lib/finance/config";
import { BANKS, needsBankAuthorization } from "@/lib/finance/banks";
import { FinanceError } from "@/lib/finance/domain";
import { audit, ensureConnections, financeWrite } from "@/lib/finance/db";

export async function PATCH(request: Request) {
  try {
    const session = await financeSession(true);
    const body = z.object({ provider: z.enum(FINANCE_PROVIDERS), enabled: z.boolean() }).strict().safeParse(await readFinanceBody(request));
    if (!body.success) throw new FinanceError("Проверьте подключение");
    const { provider, enabled } = body.data;
    if (enabled) {
      const config = configurationStatus(provider);
      if (!config.configured) throw new FinanceError(config.configurationError || "Подключение не настроено", 503);
      const conn = await prisma.financeConnection.findUnique({ where: { id: provider } });
      if (isBankProvider(provider) && needsBankAuthorization(provider) && !conn?.tokenCipher) throw new FinanceError(`Сначала выполните вход через банк ${BANKS[provider].title}`, 409);
    }
    await ensureConnections();
    await financeWrite(async tx => {
      await tx.financeConnection.update({ where: { id: provider }, data: { enabled } });
      await audit(tx, provider, "connection_changed", session.email, { enabled });
    });
    return NextResponse.json({ ok: true });
  } catch (e) { return financeResponseError(e); }
}
