-- Additive and safe to rerun. Does not alter existing data or tables.
CREATE TABLE IF NOT EXISTS "PresaleSettings" (
  "botId" TEXT NOT NULL PRIMARY KEY,
  "replacePrevious" BOOLEAN NOT NULL DEFAULT true,
  "peopleCarousel" BOOLEAN NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS "PresaleChatState" (
  "botId" TEXT NOT NULL,
  "chatId" TEXT NOT NULL,
  "messageIds" TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY ("botId", "chatId")
);
