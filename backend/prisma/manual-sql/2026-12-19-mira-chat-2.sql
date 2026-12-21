-- MIRA Chat part 2 (19 Dec 2026): system lines ("Mohit added Bheem") and forwarded messages.
-- Additive only: two new columns with defaults; existing rows become ordinary text messages.
ALTER TABLE "TeamChatMessage" ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'TEXT';
ALTER TABLE "TeamChatMessage" ADD COLUMN IF NOT EXISTS "forwarded" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS "TeamChatMessage_senderId_idx" ON "TeamChatMessage" ("senderId");
