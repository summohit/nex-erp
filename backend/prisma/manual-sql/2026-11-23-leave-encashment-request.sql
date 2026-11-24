-- #23 (23 Nov 2026): CL payout requests. `prisma db push` (deploy.sh) creates
-- this too; run by hand only if you apply schema changes manually.
CREATE TABLE IF NOT EXISTS "LeaveEncashmentRequest" (
  "id" SERIAL PRIMARY KEY,
  "companyId" INTEGER NOT NULL,
  "employeeId" INTEGER NOT NULL,
  "leaveTypeId" INTEGER NOT NULL,
  "year" INTEGER NOT NULL,
  "days" DOUBLE PRECISION NOT NULL,
  "estRatePerDay" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "estAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "payMonth" INTEGER NOT NULL,
  "payYear" INTEGER NOT NULL,
  "note" TEXT,
  "decidedById" INTEGER,
  "decidedAt" TIMESTAMP(3),
  "decisionNote" TEXT,
  "paidDays" DOUBLE PRECISION,
  "paidAmount" DOUBLE PRECISION,
  "payslipId" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS "LeaveEncashmentRequest_companyId_status_idx" ON "LeaveEncashmentRequest"("companyId", "status");
CREATE INDEX IF NOT EXISTS "LeaveEncashmentRequest_employeeId_year_idx" ON "LeaveEncashmentRequest"("employeeId", "year");
