-- 14 Dec 2026: moving a project ticket to Done needs a remark and proof files, like a task.
ALTER TABLE "ProjectTicket" ADD COLUMN IF NOT EXISTS "completionRemark" TEXT;
ALTER TABLE "ProjectTicket" ADD COLUMN IF NOT EXISTS "completionFiles" JSONB;
ALTER TABLE "ProjectTicket" ADD COLUMN IF NOT EXISTS "completedAt" TIMESTAMP(3);
ALTER TABLE "ProjectTicket" ADD COLUMN IF NOT EXISTS "completedById" INTEGER;
CREATE INDEX IF NOT EXISTS "ProjectTicket_completedById_completedAt_idx" ON "ProjectTicket" ("completedById", "completedAt");

-- 14 Dec 2026 (later): elapsed-time clock while a ticket is In progress (pauses when it leaves).
ALTER TABLE "ProjectTicket" ADD COLUMN IF NOT EXISTS "workStartedAt" TIMESTAMP(3);
ALTER TABLE "ProjectTicket" ADD COLUMN IF NOT EXISTS "runningSince" TIMESTAMP(3);
ALTER TABLE "ProjectTicket" ADD COLUMN IF NOT EXISTS "workedSeconds" INTEGER NOT NULL DEFAULT 0;
