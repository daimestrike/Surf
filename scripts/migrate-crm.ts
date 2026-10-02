/**
 * Добавочная миграция CRM: не пересоздаёт таблицы и не удаляет данные.
 * Повторный запуск допустим.
 *
 *   DATABASE_URL=file:/path/to/prod.db node --import tsx scripts/migrate-crm.ts
 *
 * Что делает:
 *  - добавляет колонки стадий/юрлица в Lead и User (ответственный — сотрудник
 *    клуба, User.isStaff), groupId в Event, attended в записях и гостях, флаги напоминаний в BotSettings;
 *  - создаёт ClubGroup, GroupMembership, StageLog, ReasonOption,
 *    OnboardingStep, Task;
 *  - переносит строку User.mmGroup в группы (сама строка остаётся);
 *  - заполняет справочники причин и шаги внедрения, если они пусты.
 */
import { PrismaClient } from "@prisma/client";
import path from "path";
import { DEFAULT_LEAVE_REASONS, DEFAULT_REJECT_REASONS, DEFAULT_ONBOARDING_STEPS } from "../src/lib/pipeline-defaults";

const db = new PrismaClient();

type Col = { name: string };

async function main() {
  const database = process.env.DATABASE_URL;
  if (!database?.startsWith("file:")) throw new Error("Ожидается SQLite DATABASE_URL");
  const backup = path.join("/tmp", `wbsurf-before-crm-${Date.now()}.db`);
  await db.$executeRawUnsafe(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);

  await db.$transaction(async tx => {
    const addCols = async (table: string, cols: Record<string, string>) => {
      const have = await tx.$queryRawUnsafe<Col[]>(`PRAGMA table_info("${table}")`);
      if (!have.length) throw new Error(`Таблица ${table} отсутствует: сначала создайте базовую схему`);
      for (const [name, ddl] of Object.entries(cols)) {
        if (!have.some(c => c.name === name)) {
          await tx.$executeRawUnsafe(`ALTER TABLE "${table}" ADD COLUMN "${name}" ${ddl}`);
        }
      }
    };

    await addCols("User", {
      stage: `TEXT NOT NULL DEFAULT 'active'`,
      stageChangedAt: `DATETIME`,
      assigneeId: `TEXT`,
      onboardingUntil: `DATETIME`,
      legalType: `TEXT`, legalName: `TEXT`, inn: `TEXT`,
      requisites: `TEXT NOT NULL DEFAULT ''`,
      leftAt: `DATETIME`, leftReason: `TEXT`,
      leftNote: `TEXT NOT NULL DEFAULT ''`,
    });

    await addCols("Lead", {
      stageChangedAt: `DATETIME`,
      assigneeId: `TEXT`,
      meetingAt: `DATETIME`,
      meetingNote: `TEXT NOT NULL DEFAULT ''`,
      legalType: `TEXT`, legalName: `TEXT`, inn: `TEXT`,
      requisites: `TEXT NOT NULL DEFAULT ''`,
      verified: `TEXT NOT NULL DEFAULT 'pending'`,
      verifiedNote: `TEXT NOT NULL DEFAULT ''`,
      contractFile: `TEXT`, contractSentAt: `DATETIME`,
      invoiceFile: `TEXT`, invoiceSentAt: `DATETIME`,
      rejectReason: `TEXT`,
      targetGroupId: `TEXT`,
    });

    await addCols("Event", { groupId: `TEXT` });
    await addCols("EventRegistration", { attended: `BOOLEAN` });
    await addCols("EventGuest", { attended: `BOOLEAN` });

    await addCols("BotSettings", {
      remindResidentsAboutPayment: `BOOLEAN NOT NULL DEFAULT false`,
      paymentReminderDays: `TEXT NOT NULL DEFAULT '[7,3,1]'`,
      remindGroupMeetings: `BOOLEAN NOT NULL DEFAULT true`,
      onboardingDays: `INTEGER NOT NULL DEFAULT 14`,
      clubRequisites: `TEXT NOT NULL DEFAULT ''`,
    });

    await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "ClubGroup" (
      "id" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL,
      "kind" TEXT NOT NULL DEFAULT 'mastermind', "city" TEXT NOT NULL DEFAULT '',
      "description" TEXT NOT NULL DEFAULT '', "curatorId" TEXT, "telegramChatId" TEXT,
      "calendarTag" TEXT NOT NULL DEFAULT '', "isActive" BOOLEAN NOT NULL DEFAULT true,
      "order" INTEGER NOT NULL DEFAULT 0,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL)`);

    await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "GroupMembership" (
      "id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT NOT NULL, "groupId" TEXT NOT NULL,
      "from" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "to" DATETIME, "note" TEXT NOT NULL DEFAULT '',
      FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE,
      FOREIGN KEY ("groupId") REFERENCES "ClubGroup"("id") ON DELETE CASCADE)`);
    await tx.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "GroupMembership_userId_idx" ON "GroupMembership"("userId")`);
    await tx.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "GroupMembership_groupId_idx" ON "GroupMembership"("groupId")`);

    await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "StageLog" (
      "id" TEXT NOT NULL PRIMARY KEY, "leadId" TEXT, "userId" TEXT,
      "from" TEXT NOT NULL, "to" TEXT NOT NULL, "adminName" TEXT NOT NULL DEFAULT '',
      "note" TEXT NOT NULL DEFAULT '', "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE,
      FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE)`);
    await tx.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "StageLog_leadId_idx" ON "StageLog"("leadId")`);
    await tx.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "StageLog_userId_idx" ON "StageLog"("userId")`);

    await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "ReasonOption" (
      "id" TEXT NOT NULL PRIMARY KEY, "scope" TEXT NOT NULL, "label" TEXT NOT NULL,
      "order" INTEGER NOT NULL DEFAULT 0, "isActive" BOOLEAN NOT NULL DEFAULT true)`);

    await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "OnboardingStep" (
      "id" TEXT NOT NULL PRIMARY KEY, "title" TEXT NOT NULL, "dayOffset" INTEGER NOT NULL DEFAULT 0,
      "forWhom" TEXT NOT NULL DEFAULT 'manager', "message" TEXT NOT NULL DEFAULT '',
      "order" INTEGER NOT NULL DEFAULT 0, "isActive" BOOLEAN NOT NULL DEFAULT true)`);

    await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "Task" (
      "id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT, "leadId" TEXT, "assigneeId" TEXT,
      "kind" TEXT NOT NULL DEFAULT 'custom', "forWhom" TEXT NOT NULL DEFAULT 'manager',
      "title" TEXT NOT NULL, "message" TEXT NOT NULL DEFAULT '',
      "dueAt" DATETIME, "doneAt" DATETIME, "sentAt" DATETIME,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE,
      FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE)`);
    await tx.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "Task_userId_idx" ON "Task"("userId")`);
    await tx.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "Task_leadId_idx" ON "Task"("leadId")`);
    await tx.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "Task_dueAt_idx" ON "Task"("dueAt")`);
  });

  // Перенос строки mmGroup в группы. Идёт через Prisma, потому что таблицы уже есть
  const withGroup = await db.user.findMany({
    where: { mmGroup: { not: null } },
    select: { id: true, mmGroup: true },
  });
  let created = 0, linked = 0;
  for (const u of withGroup) {
    const name = (u.mmGroup ?? "").trim();
    if (!name) continue;
    let group = await db.clubGroup.findFirst({ where: { name } });
    if (!group) { group = await db.clubGroup.create({ data: { name } }); created++; }
    const has = await db.groupMembership.findFirst({ where: { userId: u.id, groupId: group.id, to: null } });
    if (!has) { await db.groupMembership.create({ data: { userId: u.id, groupId: group.id } }); linked++; }
  }

  // Справочники — только если пусты, чтобы не дублировать при повторном запуске
  if ((await db.reasonOption.count()) === 0) {
    await db.reasonOption.createMany({
      data: [
        ...DEFAULT_REJECT_REASONS.map((label, order) => ({ scope: "reject", label, order })),
        ...DEFAULT_LEAVE_REASONS.map((label, order) => ({ scope: "leave", label, order })),
      ],
    });
  }
  if ((await db.onboardingStep.count()) === 0) {
    await db.onboardingStep.createMany({ data: DEFAULT_ONBOARDING_STEPS.map((s, order) => ({ ...s, order })) });
  }

  console.log(`Схема CRM готова. Групп создано: ${created}, резидентов привязано: ${linked}. Резервная копия: ${backup}`);
}

main().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => db.$disconnect());
