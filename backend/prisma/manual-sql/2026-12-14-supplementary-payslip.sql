-- 14 Dec 2026: supplementary payslips (money paid later against an already-paid month).
-- `prisma db push` (deploy.sh) creates this too; run by hand only if you apply
-- schema changes manually (e.g. to test locally against the live database).
CREATE TABLE IF NOT EXISTS "SupplementaryPayslip" (
  "id" SERIAL PRIMARY KEY,
  "companyId" INTEGER NOT NULL,
  "employeeId" INTEGER NOT NULL,
  "payslipId" INTEGER NOT NULL,
  "month" INTEGER NOT NULL,
  "year" INTEGER NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'LOP_REFUND',
  "reason" TEXT NOT NULL,
  "lines" JSONB NOT NULL,
  "totalEarnings" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "totalDeductions" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "netPay" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "paidOn" TIMESTAMP(3),
  "emailSentAt" TIMESTAMP(3),
  "createdById" INTEGER,
  "createdByName" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS "SupplementaryPayslip_companyId_year_month_idx" ON "SupplementaryPayslip"("companyId", "year", "month");
CREATE INDEX IF NOT EXISTS "SupplementaryPayslip_employeeId_idx" ON "SupplementaryPayslip"("employeeId");
CREATE INDEX IF NOT EXISTS "SupplementaryPayslip_payslipId_idx" ON "SupplementaryPayslip"("payslipId");
