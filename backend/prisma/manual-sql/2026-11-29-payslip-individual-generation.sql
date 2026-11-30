-- Point 13 (29 Nov 2026): generate salary for chosen people, with/without attendance.
ALTER TABLE "Payslip" ADD COLUMN IF NOT EXISTS "generatedIndividually" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Payslip" ADD COLUMN IF NOT EXISTS "generationMode" TEXT;
ALTER TABLE "Payslip" ADD COLUMN IF NOT EXISTS "generationNote" TEXT;
