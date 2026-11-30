-- Evidence files on Log Work entries (29 Nov 2026, point 20).
-- Same as what `prisma db push` adds on the next deploy. Safe to run twice.
ALTER TABLE "IssueTimeLog" ADD COLUMN IF NOT EXISTS "evidenceFiles" JSONB;
