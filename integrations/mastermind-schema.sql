-- Additive manual mastermind accounting. Existing tables are untouched.

CREATE TABLE IF NOT EXISTS "MastermindMeeting" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "groupId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "date" DATETIME NOT NULL,
    "endDate" DATETIME,
    "location" TEXT NOT NULL DEFAULT '',
    "priceMinor" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "previousId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MastermindMeeting_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "ClubGroup" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "MastermindMeeting_previousId_fkey" FOREIGN KEY ("previousId") REFERENCES "MastermindMeeting" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "MastermindRegistration" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "cancelled" BOOLEAN NOT NULL DEFAULT false,
    "attended" BOOLEAN,
    "note" TEXT NOT NULL DEFAULT '',
    "isGuest" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MastermindRegistration_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "MastermindMeeting" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "MastermindRegistration_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "MastermindGuest" (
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
);

CREATE TABLE IF NOT EXISTS "MastermindInvoice" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "registrationId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "paidMinor" INTEGER NOT NULL DEFAULT 0,
    "issuedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueAt" DATETIME,
    "payerName" TEXT NOT NULL,
    "payerInn" TEXT,
    "payerRequisites" TEXT NOT NULL DEFAULT '',
    "createdBy" TEXT NOT NULL,
    CONSTRAINT "MastermindInvoice_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "MastermindRegistration" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "MastermindPayment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "invoiceId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "paidAt" DATETIME NOT NULL,
    "method" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "adminName" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MastermindPayment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "MastermindInvoice" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "MastermindMeeting_groupId_date_idx" ON "MastermindMeeting"("groupId", "date");

CREATE INDEX IF NOT EXISTS "MastermindRegistration_userId_idx" ON "MastermindRegistration"("userId");

CREATE UNIQUE INDEX IF NOT EXISTS "MastermindRegistration_meetingId_userId_key" ON "MastermindRegistration"("meetingId", "userId");

CREATE UNIQUE INDEX IF NOT EXISTS "MastermindInvoice_registrationId_key" ON "MastermindInvoice"("registrationId");

CREATE UNIQUE INDEX IF NOT EXISTS "MastermindInvoice_number_key" ON "MastermindInvoice"("number");

CREATE UNIQUE INDEX IF NOT EXISTS "MastermindPayment_requestId_key" ON "MastermindPayment"("requestId");

CREATE INDEX IF NOT EXISTS "MastermindPayment_paidAt_idx" ON "MastermindPayment"("paidAt");

CREATE INDEX IF NOT EXISTS "MastermindGuest_meetingId_idx" ON "MastermindGuest"("meetingId");
