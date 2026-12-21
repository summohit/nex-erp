-- Keep a record of cancelled meetings: when, by whom and why (21 Dec 2026).
ALTER TABLE "TeamChatMeeting" ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMP(3);
ALTER TABLE "TeamChatMeeting" ADD COLUMN IF NOT EXISTS "cancelledById" INTEGER;
ALTER TABLE "TeamChatMeeting" ADD COLUMN IF NOT EXISTS "cancelReason" TEXT;
