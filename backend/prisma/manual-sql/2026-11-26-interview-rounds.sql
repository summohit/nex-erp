-- Interview rounds master list (26 Nov 2026, point 12).
-- Same as what `prisma db push` adds on the next deploy. Safe to run twice.
CREATE TABLE IF NOT EXISTS "InterviewRound" (
  "id" SERIAL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "position" INTEGER NOT NULL DEFAULT 0,
  "companyId" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "InterviewRound_companyId_name_key" ON "InterviewRound"("companyId", "name");
CREATE INDEX IF NOT EXISTS "InterviewRound_companyId_idx" ON "InterviewRound"("companyId");
