/** Ручная проверка ассистента без браузера, без автопилота: node --env-file=.env --import tsx scripts/assistant-probe.ts "запрос" */
import { runAssistant } from "../src/lib/assistant/agent";
import { sectionsFor } from "../src/lib/section-access";
import { prisma } from "../src/lib/prisma";
import { ensureSchema } from "../src/lib/schema-guard";

async function main() {
  await ensureSchema();
  // ROLE=assistant — проверить, что ассистент не даёт больше прав, чем панель
  const role = process.env.ROLE === "assistant" ? "assistant" : "super_admin";
  const admin = await prisma.admin.findFirst({ where: { role } });
  if (!admin) throw new Error(`нет аккаунта с ролью ${role}`);
  const who = { id: admin.id, email: admin.email, role: admin.role, name: admin.name, superAdmin: role === "super_admin", analytics: role === "super_admin" || admin.canSeeAnalytics, sections: sectionsFor(admin) };
  for (const message of process.argv.slice(2)) {
    const t = Date.now();
    const r = await runAssistant({ who, message, history: [], path: "/dashboard",
      // Выполнять изменения скрипту нечем — у него нет сессии сотрудника.
      // Автопилот проверяется через /api/assistant с cookie
      auto: false, emit: e => e.type === "status" && console.log("  ·", e.text) });
    console.log(`\n=== «${message}» за ${Date.now() - t} мс`);
    const c = r.classification;
    console.log(`классификатор: ${c.intent} ${Math.round(c.intentConfidence*100)}% · ${c.sections.slice(0,3).map(x=>`${x.key} ${Math.round(x.p*100)}%`).join(", ")} · ${c.ms}мс`);
    console.log(JSON.stringify({ reply: r.reply, navigate: r.navigate, steps: r.steps.map(s => s.label), memo: r.memo, suggestions: r.suggestions, fast: r.fast, proposals: r.proposals.map(p => ({ tool: p.tool, title: p.title, facts: p.facts, values: p.values, warnings: p.warnings, outward: p.outward })) }, null, 1).slice(0, 3000));
  }
  await prisma.$disconnect();
}
main();
