import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { FinanceError } from "./domain";
import { FINANCE_PROVIDERS } from "./config";

export async function ensureConnections() {
  for (const id of FINANCE_PROVIDERS) await prisma.financeConnection.upsert({ where: { id }, create: { id }, update: {} });
}

/** A write before reads serializes SQLite read/modify/write across processes. */
export async function financeWrite<T>(work: (tx: Prisma.TransactionClient) => Promise<T>, db = prisma): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(async tx => {
        await tx.$executeRaw`UPDATE "FinanceConnection" SET "id" = "id" WHERE "id" = 'alfa'`;
        return work(tx);
      }, { maxWait: 10_000, timeout: 15_000 });
    } catch (e) {
      const retry = e instanceof Prisma.PrismaClientKnownRequestError &&
        (["P1008", "P2028", "P2034"].includes(e.code) || (e.code === "P2010" && /busy|locked/i.test(JSON.stringify(e.meta))));
      if (!retry || attempt >= 3) throw e;
      await new Promise(r => setTimeout(r, 60 * (attempt + 1)));
    }
  }
}

export async function withFinanceLease<T>(id: string, work: (renew: () => Promise<void>) => Promise<T>): Promise<T> {
  await ensureConnections();
  const owner = randomUUID(), now = new Date(), expiresAt = new Date(Date.now() + 120_000);
  await prisma.financeLease.upsert({ where: { id }, create: { id, owner: "", expiresAt: new Date(0) }, update: {} });
  const claimed = await prisma.financeLease.updateMany({ where: { id, expiresAt: { lt: now } }, data: { owner, expiresAt } });
  if (!claimed.count) throw new FinanceError("Обмен уже выполняется. Дождитесь завершения.", 409);
  const renew = async () => {
    const renewed = await prisma.financeLease.updateMany({ where: { id, owner, expiresAt: { gt: new Date() } }, data: { expiresAt: new Date(Date.now() + 120_000) } });
    if (!renewed.count) throw new FinanceError("Блокировка обмена истекла. Повторите синхронизацию.", 409);
  };
  try { return await work(renew); }
  finally { await prisma.financeLease.updateMany({ where: { id, owner }, data: { expiresAt: new Date(0) } }); }
}

export async function audit(tx: Prisma.TransactionClient, entityId: string, action: string, actor: string, details: unknown) {
  await tx.financeAudit.create({ data: { entityId, action, actor, details: JSON.stringify(details) } });
}
