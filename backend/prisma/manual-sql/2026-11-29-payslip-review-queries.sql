-- Point 12 (29 Nov 2026): draft payslip review + salary queries.
CREATE TABLE IF NOT EXISTS "PayrollReview" (
  "id" SERIAL PRIMARY KEY,
  "companyId" INTEGER NOT NULL,
  "month" INTEGER NOT NULL,
  "year" INTEGER NOT NULL,
  "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "openedById" INTEGER,
  "deadline" TIMESTAMP(3) NOT NULL,
  "closedAt" TIMESTAMP(3),
  "history" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "PayrollReview_companyId_month_year_key" ON "PayrollReview"("companyId","month","year");
CREATE TABLE IF NOT EXISTS "PayslipQuery" (
  "id" SERIAL PRIMARY KEY,
  "companyId" INTEGER NOT NULL,
  "payslipId" INTEGER NOT NULL,
  "employeeId" INTEGER NOT NULL,
  "month" INTEGER NOT NULL,
  "year" INTEGER NOT NULL,
  "lineRef" TEXT NOT NULL,
  "lineLabel" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "answer" TEXT,
  "answeredById" INTEGER,
  "answeredByName" TEXT,
  "answeredByRole" TEXT,
  "answeredAt" TIMESTAMP(3),
  "history" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "PayslipQuery_companyId_month_year_idx" ON "PayslipQuery"("companyId","month","year");
CREATE INDEX IF NOT EXISTS "PayslipQuery_payslipId_idx" ON "PayslipQuery"("payslipId");
