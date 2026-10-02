-- Additive finance schema, generated from prisma/schema.prisma.
-- Source: prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script
-- Apply with npm run finance:migrate for preflight validation and a VACUUM INTO backup.
-- Existing application tables are never altered.

CREATE TABLE IF NOT EXISTS "Invoice" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "number" TEXT NOT NULL,
    "userId" TEXT,
    "description" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'RUB',
    "issuedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueAt" DATETIME,
    "status" TEXT NOT NULL DEFAULT 'unpaid',
    "paidMinor" INTEGER NOT NULL DEFAULT 0,
    "bankPaidMinor" INTEGER NOT NULL DEFAULT 0,
    "oneCPaidMinor" INTEGER,
    "oneCRefundedMinor" INTEGER NOT NULL DEFAULT 0,
    "oneCId" TEXT,
    "oneCNumber" TEXT,
    "oneCUpdatedAt" DATETIME,
    "oneCSyncedAt" DATETIME,
    "oneCExportedAt" DATETIME,
    "syncError" TEXT,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "archiveReason" TEXT,
    "payerName" TEXT NOT NULL,
    "payerInn" TEXT,
    "payerRequisites" TEXT NOT NULL DEFAULT '',
    "tariffId" TEXT,
    "membershipMonths" INTEGER NOT NULL DEFAULT 0,
    "autoExtendMembership" BOOLEAN NOT NULL DEFAULT false,
    "membershipAppliedAt" DATETIME,
    "createdBy" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Invoice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "BankTransaction" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "externalId" TEXT NOT NULL,
    "accountNumber" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'RUB',
    "bookedAt" DATETIME NOT NULL,
    "payerName" TEXT NOT NULL,
    "payerInn" TEXT,
    "purpose" TEXT NOT NULL,
    "matchNote" TEXT,
    "ignored" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE TABLE IF NOT EXISTS "InvoiceAllocation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "invoiceId" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "matchedBy" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InvoiceAllocation_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "InvoiceAllocation_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "BankTransaction" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "FinanceConnection" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "cursor" TEXT,
    "tokenCipher" TEXT,
    "tokenExpiresAt" DATETIME,
    "lastSuccessAt" DATETIME,
    "lastError" TEXT,
    "lastErrorAt" DATETIME,
    "updatedAt" DATETIME NOT NULL
);

CREATE TABLE IF NOT EXISTS "FinanceLease" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "owner" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL
);

CREATE TABLE IF NOT EXISTS "FinanceSyncRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "provider" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'running',
    "processed" INTEGER NOT NULL DEFAULT 0,
    "matched" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME
);

CREATE TABLE IF NOT EXISTS "FinanceAudit" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "entityId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "details" TEXT NOT NULL DEFAULT '{}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS "Invoice_number_key" ON "Invoice"("number");

CREATE UNIQUE INDEX IF NOT EXISTS "Invoice_oneCId_key" ON "Invoice"("oneCId");

CREATE INDEX IF NOT EXISTS "Invoice_userId_issuedAt_idx" ON "Invoice"("userId", "issuedAt");

CREATE INDEX IF NOT EXISTS "Invoice_archived_status_idx" ON "Invoice"("archived", "status");

CREATE INDEX IF NOT EXISTS "BankTransaction_bookedAt_idx" ON "BankTransaction"("bookedAt");

CREATE UNIQUE INDEX IF NOT EXISTS "BankTransaction_accountNumber_externalId_key" ON "BankTransaction"("accountNumber", "externalId");

CREATE INDEX IF NOT EXISTS "InvoiceAllocation_transactionId_idx" ON "InvoiceAllocation"("transactionId");

CREATE UNIQUE INDEX IF NOT EXISTS "InvoiceAllocation_invoiceId_transactionId_key" ON "InvoiceAllocation"("invoiceId", "transactionId");

CREATE INDEX IF NOT EXISTS "FinanceSyncRun_provider_startedAt_idx" ON "FinanceSyncRun"("provider", "startedAt");

CREATE INDEX IF NOT EXISTS "FinanceAudit_entityId_createdAt_idx" ON "FinanceAudit"("entityId", "createdAt");
