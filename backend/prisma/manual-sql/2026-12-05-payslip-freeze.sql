-- 5 Dec 2026: freeze a payslip so Regenerate and manual edits leave it alone.
ALTER TABLE "Payslip" ADD COLUMN IF NOT EXISTS "frozen" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Payslip" ADD COLUMN IF NOT EXISTS "frozenAt" TIMESTAMP(3);
ALTER TABLE "Payslip" ADD COLUMN IF NOT EXISTS "frozenById" INTEGER;
ALTER TABLE "Payslip" ADD COLUMN IF NOT EXISTS "frozenNote" TEXT;
