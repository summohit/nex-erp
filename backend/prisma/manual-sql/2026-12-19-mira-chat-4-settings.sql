-- MIRA Chat Settings page (19 Dec 2026): per-person chat settings. Safe to run twice.
ALTER TABLE "TeamChatStatus" ADD COLUMN IF NOT EXISTS "settings" JSONB;
