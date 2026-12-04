import { prisma } from "./prisma";

/**
 * Добавочные колонки, которые панель и бот досоздают в базе сами при старте.
 *
 * deploy.sh миграций не запускает, а Prisma читает каждую колонку из схемы:
 * выкатили код с новым полем, а колонки в базе нет — и падает всё, что
 * читает резидентов, включая бота. Поэтому новые поля добавляются здесь,
 * идемпотентно: есть колонка — ничего не делаем.
 *
 * Только добавление с значением по умолчанию: существующие данные не меняются.
 */
const COLUMNS: Array<{ table: string; column: string; ddl: string }> = [
  // Ветки сценария воронки, кнопки рассылок, модерация чатов Ловцом
  // Заявки в amoCRM: что обновлять в сделке, когда анкета меняется
  { table: "CrmLink", column: "contactId", ddl: `ALTER TABLE "CrmLink" ADD COLUMN "contactId" TEXT` },
  { table: "CrmLink", column: "noteId", ddl: `ALTER TABLE "CrmLink" ADD COLUMN "noteId" TEXT` },
  { table: "CrmLink", column: "syncHash", ddl: `ALTER TABLE "CrmLink" ADD COLUMN "syncHash" TEXT` },
  { table: "CrmLink", column: "syncedAt", ddl: `ALTER TABLE "CrmLink" ADD COLUMN "syncedAt" DATETIME` },
  { table: "CrmLink", column: "syncError", ddl: `ALTER TABLE "CrmLink" ADD COLUMN "syncError" TEXT` },
  { table: "PresaleScreen", column: "showIf", ddl: `ALTER TABLE "PresaleScreen" ADD COLUMN "showIf" TEXT NOT NULL DEFAULT ''` },
  { table: "Broadcast", column: "buttons", ddl: `ALTER TABLE "Broadcast" ADD COLUMN "buttons" TEXT NOT NULL DEFAULT '[]'` },
  { table: "CatcherChat", column: "moderate", ddl: `ALTER TABLE "CatcherChat" ADD COLUMN "moderate" BOOLEAN NOT NULL DEFAULT false` },
  { table: "CatcherChat", column: "stopWords", ddl: `ALTER TABLE "CatcherChat" ADD COLUMN "stopWords" TEXT NOT NULL DEFAULT ''` },
  { table: "CatcherChat", column: "rules", ddl: `ALTER TABLE "CatcherChat" ADD COLUMN "rules" TEXT NOT NULL DEFAULT ''` },
  { table: "CatcherChat", column: "rulesOnJoin", ddl: `ALTER TABLE "CatcherChat" ADD COLUMN "rulesOnJoin" BOOLEAN NOT NULL DEFAULT false` },
  { table: "CatcherChat", column: "notifyIncidents", ddl: `ALTER TABLE "CatcherChat" ADD COLUMN "notifyIncidents" BOOLEAN NOT NULL DEFAULT true` },
  // Перенос 2025: мероприятие из старой таблицы — в явку не считается
  { table: "Event", column: "archiveKey", ddl: `ALTER TABLE "Event" ADD COLUMN "archiveKey" TEXT` },
  { table: "Admin", column: "sectionAccess", ddl: `ALTER TABLE "Admin" ADD COLUMN "sectionAccess" TEXT` },
  { table: "User", column: "isModerator", ddl: `ALTER TABLE "User" ADD COLUMN "isModerator" BOOLEAN NOT NULL DEFAULT false` },
  { table: "MastermindMeeting", column: "endDate", ddl: `ALTER TABLE "MastermindMeeting" ADD COLUMN "endDate" DATETIME` },
  { table: "AppSession", column: "rustoreToken", ddl: `ALTER TABLE "AppSession" ADD COLUMN "rustoreToken" TEXT` },
  // Push на iPhone через Apple
  { table: "AppSession", column: "apnsToken", ddl: `ALTER TABLE "AppSession" ADD COLUMN "apnsToken" TEXT` },
  { table: "Admin", column: "seenRelease", ddl: `ALTER TABLE "Admin" ADD COLUMN "seenRelease" TEXT NOT NULL DEFAULT ''` },
  { table: "Admin", column: "canSeeAnalytics", ddl: `ALTER TABLE "Admin" ADD COLUMN "canSeeAnalytics" BOOLEAN NOT NULL DEFAULT false` },
  // Доска задач: задача знает доску, колонку и место в ней
  { table: "Task", column: "boardId", ddl: `ALTER TABLE "Task" ADD COLUMN "boardId" TEXT` },
  { table: "Task", column: "columnId", ddl: `ALTER TABLE "Task" ADD COLUMN "columnId" TEXT` },
  { table: "Task", column: "position", ddl: `ALTER TABLE "Task" ADD COLUMN "position" REAL NOT NULL DEFAULT 0` },
  { table: "Task", column: "description", ddl: `ALTER TABLE "Task" ADD COLUMN "description" TEXT NOT NULL DEFAULT ''` },
  { table: "Task", column: "createdBy", ddl: `ALTER TABLE "Task" ADD COLUMN "createdBy" TEXT NOT NULL DEFAULT ''` },
  { table: "Task", column: "priority", ddl: `ALTER TABLE "Task" ADD COLUMN "priority" TEXT NOT NULL DEFAULT 'normal'` },
  { table: "Task", column: "createdById", ddl: `ALTER TABLE "Task" ADD COLUMN "createdById" TEXT NOT NULL DEFAULT ''` },
  { table: "Task", column: "doneBy", ddl: `ALTER TABLE "Task" ADD COLUMN "doneBy" TEXT NOT NULL DEFAULT ''` },
  // Мероприятия: перенос, отмена и гости без записи
  { table: "Event", column: "status", ddl: `ALTER TABLE "Event" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'active'` },
  { table: "Event", column: "postponedFrom", ddl: `ALTER TABLE "Event" ADD COLUMN "postponedFrom" DATETIME` },
  { table: "Event", column: "statusNote", ddl: `ALTER TABLE "Event" ADD COLUMN "statusNote" TEXT NOT NULL DEFAULT ''` },
  { table: "Event", column: "walkIns", ddl: `ALTER TABLE "Event" ADD COLUMN "walkIns" INTEGER NOT NULL DEFAULT 0` },
  // Пришли без записи — поимённо: резидент или гость, отмеченный после начала
  { table: "EventRegistration", column: "walkIn", ddl: `ALTER TABLE "EventRegistration" ADD COLUMN "walkIn" BOOLEAN NOT NULL DEFAULT false` },
  { table: "EventGuest", column: "walkIn", ddl: `ALTER TABLE "EventGuest" ADD COLUMN "walkIn" BOOLEAN NOT NULL DEFAULT false` },
  // Открытые мероприятия: гости записываются сами через клубного бота
  { table: "Event", column: "isOpen", ddl: `ALTER TABLE "Event" ADD COLUMN "isOpen" BOOLEAN NOT NULL DEFAULT false` },
  { table: "EventGuest", column: "telegramId", ddl: `ALTER TABLE "EventGuest" ADD COLUMN "telegramId" TEXT` },
  { table: "EventGuest", column: "username", ddl: `ALTER TABLE "EventGuest" ADD COLUMN "username" TEXT` },
  // Рассылки: несколько картинок альбомом
  { table: "Broadcast", column: "images", ddl: `ALTER TABLE "Broadcast" ADD COLUMN "images" TEXT NOT NULL DEFAULT '[]'` },
  // Аналитика: секрет ссылки для Google Таблиц
  { table: "BotSettings", column: "membershipDigest", ddl: `ALTER TABLE "BotSettings" ADD COLUMN "membershipDigest" BOOLEAN NOT NULL DEFAULT false` },
  { table: "BotSettings", column: "sheetsExportToken", ddl: `ALTER TABLE "BotSettings" ADD COLUMN "sheetsExportToken" TEXT NOT NULL DEFAULT ''` },
  // Ловец: своя Google Таблица заявок
  { table: "BotSettings", column: "googleEmail", ddl: `ALTER TABLE "BotSettings" ADD COLUMN "googleEmail" TEXT NOT NULL DEFAULT ''` },
  { table: "BotSettings", column: "googleTokenCipher", ddl: `ALTER TABLE "BotSettings" ADD COLUMN "googleTokenCipher" TEXT NOT NULL DEFAULT ''` },
  { table: "BotSettings", column: "catcherSheetId", ddl: `ALTER TABLE "BotSettings" ADD COLUMN "catcherSheetId" TEXT NOT NULL DEFAULT ''` },
  { table: "BotSettings", column: "catcherSheetUrl", ddl: `ALTER TABLE "BotSettings" ADD COLUMN "catcherSheetUrl" TEXT NOT NULL DEFAULT ''` },
  { table: "BotSettings", column: "catcherSheetSyncedAt", ddl: `ALTER TABLE "BotSettings" ADD COLUMN "catcherSheetSyncedAt" DATETIME` },
  { table: "BotSettings", column: "catcherSheetError", ddl: `ALTER TABLE "BotSettings" ADD COLUMN "catcherSheetError" TEXT NOT NULL DEFAULT ''` },
  { table: "BotSettings", column: "catcherSheetLockUntil", ddl: `ALTER TABLE "BotSettings" ADD COLUMN "catcherSheetLockUntil" DATETIME` },
  { table: "User", column: "birthday", ddl: `ALTER TABLE "User" ADD COLUMN "birthday" TEXT` },
  { table: "Admin", column: "lastSeenAt", ddl: `ALTER TABLE "Admin" ADD COLUMN "lastSeenAt" DATETIME` },
  { table: "Lead", column: "sheetHash", ddl: `ALTER TABLE "Lead" ADD COLUMN "sheetHash" TEXT` },
  // Мастермайнд: резидент из другой группы — гостем на одну встречу
  { table: "MastermindRegistration", column: "isGuest", ddl: `ALTER TABLE "MastermindRegistration" ADD COLUMN "isGuest" BOOLEAN NOT NULL DEFAULT false` },
];

/**
 * Новые таблицы — тот же принцип: IF NOT EXISTS, ничего существующего не
 * трогаем. SQL — ровно то, что генерирует Prisma для этих моделей
 * (prisma migrate diff), чтобы база не отличалась от схемы.
 */
const TABLES: Array<{ table: string; ddl: string[] }> = [
  // Гости мастермайнда не из клуба
  { table: "MastermindGuest", ddl: [`CREATE TABLE IF NOT EXISTS "MastermindGuest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingId" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT,
    "phone" TEXT,
    "phoneDigits" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    "attended" BOOLEAN,
    "addedBy" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MastermindGuest_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "MastermindMeeting" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`, `CREATE INDEX IF NOT EXISTS "MastermindGuest_meetingId_idx" ON "MastermindGuest"("meetingId")`] },
  // Опросы в клубном боте
  { table: "Survey", ddl: [
    `CREATE TABLE IF NOT EXISTS "Survey" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "intro" TEXT NOT NULL DEFAULT '',
    "thanks" TEXT NOT NULL DEFAULT 'Спасибо! Ваши ответы помогут сделать клуб лучше 🙌',
    "eventId" TEXT,
    "audience" TEXT NOT NULL DEFAULT 'event',
    "audienceRef" TEXT NOT NULL DEFAULT '',
    "anonymous" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "botId" TEXT NOT NULL DEFAULT '',
    "sentAt" DATETIME,
    "closedAt" DATETIME,
    "aiSummary" TEXT NOT NULL DEFAULT '',
    "aiSummaryAt" DATETIME,
    "createdBy" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
)`,
  ] },
  { table: "SurveyQuestion", ddl: [
    `CREATE TABLE IF NOT EXISTS "SurveyQuestion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "surveyId" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "text" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'single',
    "options" TEXT NOT NULL DEFAULT '[]',
    "allowOther" BOOLEAN NOT NULL DEFAULT false,
    "optional" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "SurveyQuestion_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "Survey" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
    `CREATE INDEX IF NOT EXISTS "SurveyQuestion_surveyId_idx" ON "SurveyQuestion"("surveyId")`,
  ] },
  { table: "SurveyResponse", ddl: [
    `CREATE TABLE IF NOT EXISTS "SurveyResponse" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "surveyId" TEXT NOT NULL,
    "userId" TEXT,
    "telegramId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'sent',
    "step" INTEGER NOT NULL DEFAULT 0,
    "awaitingText" BOOLEAN NOT NULL DEFAULT false,
    "error" TEXT NOT NULL DEFAULT '',
    "sentAt" DATETIME,
    "startedAt" DATETIME,
    "completedAt" DATETIME,
    CONSTRAINT "SurveyResponse_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "Survey" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
    `CREATE INDEX IF NOT EXISTS "SurveyResponse_telegramId_idx" ON "SurveyResponse"("telegramId")`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "SurveyResponse_surveyId_telegramId_key" ON "SurveyResponse"("surveyId", "telegramId")`,
  ] },
  { table: "SurveyAnswer", ddl: [
    `CREATE TABLE IF NOT EXISTS "SurveyAnswer" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "responseId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "optionIndex" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SurveyAnswer_responseId_fkey" FOREIGN KEY ("responseId") REFERENCES "SurveyResponse" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SurveyAnswer_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "SurveyQuestion" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
    `CREATE INDEX IF NOT EXISTS "SurveyAnswer_questionId_idx" ON "SurveyAnswer"("questionId")`,
    `CREATE INDEX IF NOT EXISTS "SurveyAnswer_responseId_idx" ON "SurveyAnswer"("responseId")`,
  ] },
  { table: "TaskBoard", ddl: [`CREATE TABLE IF NOT EXISTS "TaskBoard" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`] },
  { table: "TaskColumn", ddl: [`CREATE TABLE IF NOT EXISTS "TaskColumn" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "boardId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "isDone" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "TaskColumn_boardId_fkey" FOREIGN KEY ("boardId") REFERENCES "TaskBoard" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`, `CREATE INDEX IF NOT EXISTS "TaskColumn_boardId_idx" ON "TaskColumn"("boardId")`] },
  { table: "TaskComment", ddl: [`CREATE TABLE IF NOT EXISTS "TaskComment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "taskId" TEXT NOT NULL,
    "authorName" TEXT NOT NULL,
    "authorId" TEXT NOT NULL DEFAULT '',
    "body" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TaskComment_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`, `CREATE INDEX IF NOT EXISTS "TaskComment_taskId_idx" ON "TaskComment"("taskId")`] },
  { table: "TaskFile", ddl: [`CREATE TABLE IF NOT EXISTS "TaskFile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "taskId" TEXT NOT NULL,
    "commentId" TEXT,
    "file" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TaskFile_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TaskFile_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "TaskComment" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`, `CREATE INDEX IF NOT EXISTS "TaskFile_taskId_idx" ON "TaskFile"("taskId")`] },
  { table: "TaskMember", ddl: [`CREATE TABLE IF NOT EXISTS "TaskMember" (
    "taskId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    PRIMARY KEY ("taskId", "userId"),
    CONSTRAINT "TaskMember_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TaskMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`, `CREATE INDEX IF NOT EXISTS "TaskMember_userId_idx" ON "TaskMember"("userId")`] },
  // Остатки банков: отдельная таблица, финансовые таблицы finance:migrate не меняем
  { table: "BankBalance", ddl: [`CREATE TABLE IF NOT EXISTS "BankBalance" (
    "provider" TEXT NOT NULL PRIMARY KEY,
    "accountNumber" TEXT NOT NULL,
    "balanceMinor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'RUB',
    "fetchedAt" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL
)`] },
  // Внешние CRM: снимок воронок и переданные заявки
  { table: "CrmConnection", ddl: [`CREATE TABLE IF NOT EXISTS "CrmConnection" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "summary" TEXT,
    "summaryAt" DATETIME,
    "lastError" TEXT,
    "lastErrorAt" DATETIME,
    "updatedAt" DATETIME NOT NULL
)`] },
  // Мобильное приложение: сессии и коды входа
  { table: "AppSession", ddl: [`CREATE TABLE IF NOT EXISTS "AppSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "refreshHash" TEXT NOT NULL,
    "deviceName" TEXT NOT NULL DEFAULT '',
    "platform" TEXT NOT NULL DEFAULT 'android',
    "appVersion" TEXT NOT NULL DEFAULT '',
    "pushToken" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL,
    "revokedAt" DATETIME
)`, `CREATE UNIQUE INDEX IF NOT EXISTS "AppSession_refreshHash_key" ON "AppSession"("refreshHash")`,
    `CREATE INDEX IF NOT EXISTS "AppSession_userId_idx" ON "AppSession"("userId")`] },
  { table: "OtpCode", ddl: [`CREATE TABLE IF NOT EXISTS "OtpCode" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "phoneDigits" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" DATETIME NOT NULL,
    "usedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`, `CREATE INDEX IF NOT EXISTS "OtpCode_phoneDigits_idx" ON "OtpCode"("phoneDigits")`] },
  // Визитки резидентов и знакомства в приложении
  { table: "MemberCard", ddl: [`CREATE TABLE IF NOT EXISTS "MemberCard" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "company" TEXT NOT NULL DEFAULT '',
    "position" TEXT NOT NULL DEFAULT '',
    "city" TEXT NOT NULL DEFAULT '',
    "canHelp" TEXT NOT NULL DEFAULT '',
    "website" TEXT NOT NULL DEFAULT '',
    "avatar" TEXT,
    "showPhone" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
)`, `CREATE UNIQUE INDEX IF NOT EXISTS "MemberCard_userId_key" ON "MemberCard"("userId")`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "MemberCard_code_key" ON "MemberCard"("code")`] },
  { table: "MemberContact", ddl: [`CREATE TABLE IF NOT EXISTS "MemberContact" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'qr',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`, `CREATE INDEX IF NOT EXISTS "MemberContact_ownerId_idx" ON "MemberContact"("ownerId")`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "MemberContact_ownerId_contactId_key" ON "MemberContact"("ownerId", "contactId")`] },
  { table: "CrmLink", ddl: [`CREATE TABLE IF NOT EXISTS "CrmLink" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "leadId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CrmLink_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`, `CREATE UNIQUE INDEX IF NOT EXISTS "CrmLink_leadId_provider_key" ON "CrmLink"("leadId", "provider")`] },
  // Финансы: расходы клуба и разборы ИИ
  { table: "Expense", ddl: [`CREATE TABLE IF NOT EXISTS "Expense" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'other',
    "amount" INTEGER NOT NULL,
    "repeat" TEXT NOT NULL DEFAULT 'once',
    "startDate" DATETIME NOT NULL,
    "endDate" DATETIME,
    "person" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "createdBy" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
)`, `CREATE INDEX IF NOT EXISTS "Expense_startDate_idx" ON "Expense"("startDate")`] },
  { table: "FinanceAdvice", ddl: [`CREATE TABLE IF NOT EXISTS "FinanceAdvice" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "question" TEXT NOT NULL DEFAULT '',
    "periodFrom" TEXT NOT NULL,
    "periodTo" TEXT NOT NULL,
    "answer" TEXT NOT NULL DEFAULT '',
    "error" TEXT NOT NULL DEFAULT '',
    "adminName" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
)`, `CREATE INDEX IF NOT EXISTS "FinanceAdvice_createdAt_idx" ON "FinanceAdvice"("createdAt")`] },
  // Шаблоны ответов в диалогах
  { table: "ReplyTemplate", ddl: [`CREATE TABLE IF NOT EXISTS "ReplyTemplate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "uses" INTEGER NOT NULL DEFAULT 0,
    "createdBy" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
)`] },  // Уведомления в мобильное приложение
  { table: "AppNotification", ddl: [`CREATE TABLE IF NOT EXISTS "AppNotification" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "link" TEXT NOT NULL DEFAULT '',
    "dedupeKey" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`, `CREATE UNIQUE INDEX IF NOT EXISTS "AppNotification_userId_dedupeKey_key" ON "AppNotification"("userId", "dedupeKey")`,
    `CREATE INDEX IF NOT EXISTS "AppNotification_userId_createdAt_idx" ON "AppNotification"("userId", "createdAt")`] },
  // Что Ловец сделал в чате: удалил рекламу, не смог удалить
  { table: "CatcherIncident", ddl: [`CREATE TABLE IF NOT EXISTS "CatcherIncident" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "botId" TEXT NOT NULL,
    "chatId" TEXT NOT NULL,
    "chatTitle" TEXT NOT NULL DEFAULT '',
    "userId" TEXT NOT NULL,
    "userName" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "text" TEXT NOT NULL DEFAULT '',
    "reason" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`, `CREATE INDEX IF NOT EXISTS "CatcherIncident_botId_chatId_createdAt_idx" ON "CatcherIncident"("botId", "chatId", "createdAt")`,
    `CREATE INDEX IF NOT EXISTS "CatcherIncident_userId_createdAt_idx" ON "CatcherIncident"("userId", "createdAt")`] },
  // Перенос 2025: отметки при просмотре и журнал переноса
  { table: "ArchiveReview", ddl: [`CREATE TABLE IF NOT EXISTS "ArchiveReview" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "data" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL DEFAULT '',
    "updatedAt" DATETIME NOT NULL
)`] },
  // Турнир: отдельный бот с модулем «Турнир», заявки и оплата взносов
  { table: "Tournament", ddl: [`CREATE TABLE IF NOT EXISTS "Tournament" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "date" DATETIME NOT NULL,
    "place" TEXT NOT NULL DEFAULT '',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "poster" TEXT,
    "welcomeText" TEXT NOT NULL DEFAULT '',
    "notEntrepreneurText" TEXT NOT NULL DEFAULT '',
    "categoryBText" TEXT NOT NULL DEFAULT '',
    "racketText" TEXT NOT NULL DEFAULT '',
    "kidsText" TEXT NOT NULL DEFAULT '',
    "doneText" TEXT NOT NULL DEFAULT '',
    "paymentText" TEXT NOT NULL DEFAULT '',
    "paidText" TEXT NOT NULL DEFAULT '',
    "chatUrl" TEXT NOT NULL DEFAULT '',
    "channelUrl" TEXT NOT NULL DEFAULT '',
    "feeResident" INTEGER NOT NULL DEFAULT 2500,
    "feeGuest" INTEGER NOT NULL DEFAULT 4000,
    "qrResident" TEXT,
    "qrGuest" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
)`] },
  { table: "TournamentEntry", ddl: [`CREATE TABLE IF NOT EXISTS "TournamentEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tournamentId" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "telegramId" TEXT NOT NULL,
    "username" TEXT,
    "tgName" TEXT NOT NULL DEFAULT '',
    "fullName" TEXT NOT NULL DEFAULT '',
    "phone" TEXT,
    "phoneDigits" TEXT,
    "entrepreneur" BOOLEAN,
    "category" TEXT,
    "categoryAgreed" BOOLEAN,
    "partner" TEXT,
    "partnerInfo" TEXT NOT NULL DEFAULT '',
    "racket" BOOLEAN,
    "kids" BOOLEAN,
    "step" TEXT NOT NULL DEFAULT 'name',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "statusReason" TEXT NOT NULL DEFAULT '',
    "residentId" TEXT,
    "fee" INTEGER,
    "receiptFileId" TEXT,
    "receiptFile" TEXT,
    "receiptType" TEXT,
    "receiptAt" DATETIME,
    "submittedAt" DATETIME,
    "paidAt" DATETIME,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "TournamentEntry_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
    `CREATE INDEX IF NOT EXISTS "TournamentEntry_status_idx" ON "TournamentEntry"("status")`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "TournamentEntry_tournamentId_telegramId_key" ON "TournamentEntry"("tournamentId", "telegramId")`] },
];

let done: Promise<void> | null = null;

export function ensureSchema(): Promise<void> {
  done ??= (async () => {
    for (const t of TABLES) {
      try {
        for (const sql of t.ddl) await prisma.$executeRawUnsafe(sql);
      } catch (e) {
        console.error(`[schema] таблица ${t.table}:`, (e as Error).message);
      }
    }
    for (const c of COLUMNS) {
      try {
        const cols = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info("${c.table}")`);
        if (cols.length === 0 || cols.some(x => x.name === c.column)) continue;
        await prisma.$executeRawUnsafe(c.ddl);
        console.log(`[schema] добавлена колонка ${c.table}.${c.column}`);
      } catch (e) {
        // Не роняем запуск: вторая копия процесса могла добавить колонку
        // одновременно с нами, а остальное приложение работает и без этого
        console.error(`[schema] ${c.table}.${c.column}:`, (e as Error).message);
      }
    }
  })();
  return done;
}
