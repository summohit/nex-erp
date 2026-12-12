-- 12 Dec 2026: saved Resource Estimates (reopen, edit, save to a project).
-- `prisma db push` (deploy.sh) creates this too; run by hand only if you apply
-- schema changes manually (e.g. to test locally against the live database).
CREATE TABLE IF NOT EXISTS "ResourceEstimate" (
  "id" SERIAL PRIMARY KEY,
  "companyId" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "startDate" TIMESTAMP(3),
  "endDate" TIMESTAMP(3),
  "budgetAmount" DOUBLE PRECISION,
  "rows" JSONB NOT NULL,
  "totalHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "totalCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "projectId" INTEGER,
  "appliedAt" TIMESTAMP(3),
  "revisionOfId" INTEGER,
  "createdById" INTEGER,
  "createdByName" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS "ResourceEstimate_companyId_createdAt_idx" ON "ResourceEstimate"("companyId", "createdAt");
CREATE INDEX IF NOT EXISTS "ResourceEstimate_projectId_idx" ON "ResourceEstimate"("projectId");
