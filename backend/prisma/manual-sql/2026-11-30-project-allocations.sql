-- Points 16/18 (30 Nov 2026): planned hours per person + change log.
CREATE TABLE IF NOT EXISTS "ProjectAllocation" (
  "id" SERIAL PRIMARY KEY,
  "companyId" INTEGER NOT NULL,
  "projectId" INTEGER NOT NULL,
  "employeeId" INTEGER NOT NULL,
  "plannedHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "months" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "ProjectAllocation_projectId_employeeId_key" ON "ProjectAllocation"("projectId","employeeId");
CREATE INDEX IF NOT EXISTS "ProjectAllocation_companyId_employeeId_idx" ON "ProjectAllocation"("companyId","employeeId");
CREATE TABLE IF NOT EXISTS "ProjectAllocationLog" (
  "id" SERIAL PRIMARY KEY,
  "companyId" INTEGER NOT NULL,
  "projectId" INTEGER NOT NULL,
  "employeeId" INTEGER NOT NULL,
  "action" TEXT NOT NULL,
  "oldHours" DOUBLE PRECISION,
  "newHours" DOUBLE PRECISION,
  "oldMonths" JSONB,
  "newMonths" JSONB,
  "reason" TEXT,
  "changedById" INTEGER,
  "changedByName" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "ProjectAllocationLog_projectId_createdAt_idx" ON "ProjectAllocationLog"("projectId","createdAt");
