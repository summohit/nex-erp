-- MIRA Chat: presence status + status message (19 Dec 2026). Safe to run twice.
CREATE TABLE IF NOT EXISTS "TeamChatStatus" (
  "userId"       INTEGER PRIMARY KEY,
  "companyId"    INTEGER NOT NULL,
  "status"       TEXT NOT NULL DEFAULT 'AUTO',
  "message"      TEXT,
  "messageUntil" TIMESTAMP(3),
  "updatedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "TeamChatStatus_companyId_idx" ON "TeamChatStatus"("companyId");
