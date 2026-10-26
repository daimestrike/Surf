import { prisma } from "../prisma";
import { BANKS, needsBankAuthorization } from "./banks";
import { OneCClient, loadOneCMapping } from "./onec";
import { importBankDay, importOneCSnapshots, rematchTransactions } from "./service";
import { audit, financeWrite, ensureConnections, withFinanceLease } from "./db";
import { FinanceError, dateRange, moscowDate } from "./domain";
import { configurationStatus, isBankProvider, FINANCE_PROVIDERS, type BankProvider, type FinanceProvider } from "./config";

export function safeFinanceError(e: unknown): string {
  return e instanceof FinanceError ? e.message : "Ошибка обмена. Проверьте схему данных и журнал интеграции.";
}

export type SyncResult = { provider: string; status: string; processed?: number; matched?: number; error?: string; balanceError?: string };

/** Остаток — дополнительная информация: его ошибка не отменяет загруженную выписку */
async function refreshBalance(provider: BankProvider): Promise<string | undefined> {
  const fetchBalance = BANKS[provider].fetchBalance;
  if (!fetchBalance) return undefined;
  try {
    const balance = await fetchBalance();
    const data = { accountNumber: balance.accountNumber, balanceMinor: balance.balanceMinor, currency: balance.currency, fetchedAt: new Date() };
    await prisma.bankBalance.upsert({ where: { provider }, create: { provider, ...data }, update: data });
    return undefined;
  } catch (e) { return safeFinanceError(e); }
}

export async function syncFinance(options: { provider?: FinanceProvider | "all"; from?: string; until?: string; scheduled?: boolean } = {}) {
  return withFinanceLease("finance:sync", async renew => {
    await prisma.financeSyncRun.updateMany({ where: { status: "running", startedAt: { lt: new Date(Date.now() - 120_000) } },
      data: { status: "error", error: "Предыдущий процесс обмена был прерван. Повторный запуск безопасен.", finishedAt: new Date() } });
    const result: SyncResult[] = [];
    // Import accounting invoices before matching bank statements.
    for (const provider of FINANCE_PROVIDERS) {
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
      let processed = 0, matched = 0, balanceError: string | undefined;
      try {
        const config = configurationStatus(provider);
        if (!config.configured) throw new FinanceError(config.configurationError || "Подключение не настроено", 503);
        if (isBankProvider(provider)) {
          const bank = BANKS[provider];
          if (needsBankAuthorization(provider) && !conn.tokenCipher) throw new FinanceError(`Сначала выполните вход через банк ${bank.title}`, 503);
          const today = moscowDate(), until = options.until || today;
          const lookback = moscowDate(new Date(Date.now() - 6 * 86400_000));
          const overlap = conn.cursor ? moscowDate(new Date(Date.parse(`${conn.cursor}T12:00:00+03:00`) - 3 * 86400_000)) : null;
          const configuredStart = process.env[`${provider.toUpperCase()}_SYNC_FROM`] || lookback;
          // An old bootstrap date catches up one month at a time across scheduled runs.
          const from = options.from || overlap || configuredStart;
          const cappedUntil = !options.from && Date.parse(`${until}T12:00:00+03:00`) - Date.parse(`${from}T12:00:00+03:00`) > 30 * 86400_000
            ? moscowDate(new Date(Date.parse(`${from}T12:00:00+03:00`) + 30 * 86400_000)) : until;
          for (const day of dateRange(from, cappedUntil)) {
            const rows = await bank.fetchDay(day, renew);
            for (let offset = 0; offset < rows.length; offset += 100) {
              await renew();
              const imported = await importBankDay(rows.slice(offset, offset + 100));
              processed += imported.processed; matched += imported.matched;
            }
            // A historical backfill must not move the automatic cursor backwards.
            const current = await prisma.financeConnection.findUniqueOrThrow({ where: { id: provider } });
            if (!current.cursor || current.cursor < day) await prisma.financeConnection.update({ where: { id: provider }, data: { cursor: day } });
          }
          await renew();
          balanceError = await refreshBalance(provider);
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
        result.push({ provider, status: "success", processed, matched, ...(balanceError ? { balanceError } : {}) });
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
  const [connections, balances] = await Promise.all([
    prisma.financeConnection.findMany({ select: {
      id: true, enabled: true, cursor: true, tokenCipher: true, tokenExpiresAt: true, lastSuccessAt: true, lastError: true, lastErrorAt: true,
    } }),
    prisma.bankBalance.findMany(),
  ]);
  const order = (id: string) => FINANCE_PROVIDERS.indexOf(id as FinanceProvider);
  return connections.filter(c => order(c.id) >= 0).sort((a, b) => order(a.id) - order(b.id)).map(({ tokenCipher, ...c }) => {
    const provider = c.id as FinanceProvider, bank = isBankProvider(provider);
    const authorization = bank && needsBankAuthorization(provider);
    const sandbox = process.env[`${provider.toUpperCase()}_ENVIRONMENT`] !== "production";
    const balance = balances.find(b => b.provider === provider);
    return { ...c, ...configurationStatus(provider),
      kind: bank ? "bank" : "accounting", title: bank ? BANKS[provider].title : "1С:Фреш",
      authorization, authorized: authorization ? !!tokenCipher : true,
      environment: bank ? (sandbox ? "sandbox" : "production") : "1cfresh",
      balance: balance ? { balanceMinor: Number(balance.balanceMinor), currency: balance.currency, fetchedAt: balance.fetchedAt } : null,
    };
  });
}
