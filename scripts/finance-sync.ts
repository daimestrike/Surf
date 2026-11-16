import { loadEnvConfig } from "@next/env";

const worker = process.argv.includes("--worker");
loadEnvConfig(process.cwd());
let stopped = false;
process.once("SIGINT", () => { stopped = true; });
process.once("SIGTERM", () => { stopped = true; });

async function main() {
  // Load the same .env files as Next before importing Prisma or connector code.
  const [{ prisma }, { syncFinance, safeFinanceError }, { ensureSchema }] = await Promise.all([
    import("../src/lib/prisma"), import("../src/lib/finance/sync"), import("../src/lib/schema-guard"),
  ]);
  try {
    // Worker может стартовать раньше панели: таблица остатков должна существовать
    await ensureSchema();
    do {
      try {
        const results = await syncFinance({ scheduled: worker });
        for (const result of results) if (result.status !== "disabled") console.log(JSON.stringify(result));
        if (!worker && results.some(result => result.status === "error")) process.exitCode = 1;
      } catch (e) { console.error(safeFinanceError(e)); if (!worker) process.exitCode = 1; }
      if (worker && !stopped) {
        for (let i = 0; i < 60 && !stopped; i++) await new Promise(resolve => setTimeout(resolve, 1000));
      }
    } while (worker && !stopped);
  } finally { await prisma.$disconnect(); }
}
main().catch(() => { console.error("Не удалось запустить процесс обмена"); process.exitCode = 1; });
