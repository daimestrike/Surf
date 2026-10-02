import { prisma } from "../prisma";
import { fetchAlfaDay } from "./alfa";
import { OneCClient, loadOneCMapping } from "./onec";
import { importBankDay, importOneCSnapshots, rematchTransactions } from "./service";
import { audit, financeWrite, ensureConnections, withFinanceLease } from "./db";
import { FinanceError, dateRange, moscowDate } from "./domain";
import { configurationStatus } from "./config";

export function safeFinanceError(e: unknown): string {
  return e instanceof FinanceError ? e.message : "Ошибка обмена. Проверьте схему данных и журнал интеграции.";
}

export async function syncFinance(options: { provider?: "alfa" | "onec" | "all"; from?: string; until?: string; scheduled?: boolean } = {}) {
  return withFinanceLease("finance:sync", async renew => {
    await prisma.financeSyncRun.updateMany({ where: { status: "running", startedAt: { lt: new Date(Date.now() - 120_000) } },
      data: { status: "error", error: "Предыдущий процесс обмена был прерван. Повторный запуск безопасен.", finishedAt: new Date() } });
    const result: Array<{ provider: string; status: string; processed?: number; matched?: number; error?: string }> = [];
    // Import accounting invoices before matching bank statements.
    for (const provider of ["onec", "alfa"] as const) {
      if (options.provider && options.provider !== "all" && provider !== options.provider) continue;
      const conn = await prisma.financeConnection.findUniqueOrThrow({ where: { id: provider } });
      if (!conn.enabled) { result.push({ provider, status: "disabled" }); continue; }
      if (options.scheduled) {
        const lastRun = await prisma.financeSyncRun.findFirst({ where: { provider }, orderBy: { startedAt: "desc" } });
        const minutes = Math.max(5, Number(process.env.FINANCE_SYNC_INTERVAL_MINUTES) || 15);
        if (lastRun && Date.now() - lastRun.startedAt.getTime() < minutes * 60_000) continue;
      }
      await renew();
      const run = await prisma.financeSyncRun.create({ data: { provider } });
      let processed = 0, matched = 0;
      try {
        const config = configurationStatus(provider);
        if (!config.configured) throw new FinanceError(config.configurationError || "Подключение не настроено", 503);
        if (provider === "alfa") {
          const today = moscowDate(), until = options.until || today;
          const lookback = moscowDate(new Date(Date.now() - 6 * 86400_000));
          const overlap = conn.cursor ? moscowDate(new Date(Date.parse(`${conn.cursor}T12:00:00+03:00`) - 3 * 86400_000)) : null;
          const configuredStart = process.env.ALFA_SYNC_FROM || lookback;
          // An old bootstrap date catches up one month at a time across scheduled runs.
          const from = options.from || overlap || configuredStart;
          const cappedUntil = !options.from && Date.parse(`${until}T12:00:00+03:00`) - Date.parse(`${from}T12:00:00+03:00`) > 30 * 86400_000
            ? moscowDate(new Date(Date.parse(`${from}T12:00:00+03:00`) + 30 * 86400_000)) : until;
          for (const day of dateRange(from, cappedUntil)) {
            const rows = await fetchAlfaDay(day, renew);
            for (let offset = 0; offset < rows.length; offset += 100) {
              await renew();
              const imported = await importBankDay(rows.slice(offset, offset + 100));
              processed += imported.processed; matched += imported.matched;
            }
            // A historical backfill must not move the automatic cursor backwards.
            const current = await prisma.financeConnection.findUniqueOrThrow({ where: { id: "alfa" } });
            if (!current.cursor || current.cursor < day) await prisma.financeConnection.update({ where: { id: "alfa" }, data: { cursor: day } });
          }
        } else {
          const client = new OneCClient(await loadOneCMapping(), renew);
          // Complete reads are validated before any snapshot is committed.
          const snapshots = await client.snapshots();
          await renew();
          const imported = await importOneCSnapshots(snapshots);
          processed = imported.processed; matched = imported.matched;
          const pending = await prisma.invoice.findMany({ where: { oneCId: null, archived: false, userId: { not: null } }, orderBy: { issuedAt: "asc" } });
          let exportErrors = 0;
          for (const invoice of pending) {
            await renew();
            try {
              const created = await client.createInvoice(invoice);
              await financeWrite(async tx => {
                await tx.invoice.update({ where: { id: invoice.id }, data: { oneCId: created.id, oneCNumber: created.number, oneCExportedAt: new Date(), syncError: null } });
                await audit(tx, invoice.id, "onec_exported", "integration", created);
              });
              processed++;
            } catch (e) {
              exportErrors++;
              await prisma.invoice.update({ where: { id: invoice.id }, data: { syncError: safeFinanceError(e) } });
            }
          }
          matched += await rematchTransactions();
          if (exportErrors) throw new FinanceError(`Не выгружено счетов: ${exportErrors}. Причина указана в каждом счете.`, 502);
        }
        await prisma.financeConnection.update({ where: { id: provider }, data: { lastSuccessAt: new Date(), lastError: null, lastErrorAt: null } });
        await prisma.financeSyncRun.update({ where: { id: run.id }, data: { status: "success", processed, matched, finishedAt: new Date() } });
        result.push({ provider, status: "success", processed, matched });
      } catch (e) {
        const error = safeFinanceError(e);
        await prisma.financeConnection.update({ where: { id: provider }, data: { lastError: error, lastErrorAt: new Date() } });
        await prisma.financeSyncRun.update({ where: { id: run.id }, data: { status: "error", processed, matched, error, finishedAt: new Date() } });
        result.push({ provider, status: "error", processed, matched, error });
      }
    }
    return result;
  });
}

export async function financeConnections() {
  await ensureConnections();
  const connections = await prisma.financeConnection.findMany({ select: {
    id: true, enabled: true, cursor: true, tokenExpiresAt: true, lastSuccessAt: true, lastError: true, lastErrorAt: true,
  } });
  const alfa = await prisma.financeConnection.findUnique({ where: { id: "alfa" }, select: { tokenCipher: true } });
  return connections.map(c => ({ ...c, ...configurationStatus(c.id as "alfa" | "onec"),
    authorized: c.id === "alfa" ? !!alfa?.tokenCipher : true,
    environment: c.id === "alfa" ? (process.env.ALFA_ENVIRONMENT === "production" ? "production" : "sandbox") : "1cfresh",
  }));
}
