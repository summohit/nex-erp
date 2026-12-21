-- Letterhead generator (21 Dec 2026). Super Admin only. Safe to run twice.
-- Recreates Saanvi's two tables (they are no longer on the live DB) and adds saved signatures / stamps.
CREATE TABLE IF NOT EXISTS "LetterheadSequence" (
  "id" SERIAL PRIMARY KEY,
  "companyId" INTEGER NOT NULL,
  "departmentId" INTEGER NOT NULL,
  "year" INTEGER NOT NULL,
  "lastNumber" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "LetterheadSequence_companyId_departmentId_year_key" UNIQUE ("companyId", "departmentId", "year")
);

CREATE TABLE IF NOT EXISTS "LetterheadSignature" (
  "id" SERIAL PRIMARY KEY,
  "companyId" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "designation" TEXT,
  "imageUrl" TEXT NOT NULL,
  "createdById" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "LetterheadSignature_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "Letterhead" (
  "id" SERIAL PRIMARY KEY,
  "companyId" INTEGER NOT NULL,
  "departmentId" INTEGER NOT NULL,
  "refNo" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "letterDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "toName" TEXT,
  "toAddress" TEXT,
  "signatory" TEXT,
  "signatoryTitle" TEXT,
  "signatureId" INTEGER,
  "createdById" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "Letterhead_companyId_refNo_key" UNIQUE ("companyId", "refNo"),
  CONSTRAINT "Letterhead_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE,
  CONSTRAINT "Letterhead_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT,
  CONSTRAINT "Letterhead_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT,
  CONSTRAINT "Letterhead_signatureId_fkey" FOREIGN KEY ("signatureId") REFERENCES "LetterheadSignature"("id") ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS "Letterhead_companyId_departmentId_letterDate_idx" ON "Letterhead"("companyId", "departmentId", "letterDate");
