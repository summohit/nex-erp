-- 14 Dec 2026: Document Vault. `prisma db push` (deploy.sh) creates these too;
-- run by hand only to test locally against the live database.
CREATE TABLE IF NOT EXISTS "VaultFolder" (
  "id" SERIAL PRIMARY KEY,
  "companyId" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "color" TEXT NOT NULL DEFAULT 'blue',
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS "VaultFolder_companyId_idx" ON "VaultFolder"("companyId");

CREATE TABLE IF NOT EXISTS "VaultDocument" (
  "id" SERIAL PRIMARY KEY,
  "companyId" INTEGER NOT NULL,
  "folderId" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "allowDownload" BOOLEAN NOT NULL DEFAULT false,
  "audience" JSONB NOT NULL,
  "reviewDate" TIMESTAMP(3),
  "expiryDate" TIMESTAMP(3),
  "currentVersionId" INTEGER,
  "publishedAt" TIMESTAMP(3),
  "reviewNotifiedAt" TIMESTAMP(3),
  "createdById" INTEGER,
  "createdByName" TEXT,
  "updatedByName" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS "VaultDocument_companyId_folderId_idx" ON "VaultDocument"("companyId", "folderId");
CREATE INDEX IF NOT EXISTS "VaultDocument_companyId_status_idx" ON "VaultDocument"("companyId", "status");

CREATE TABLE IF NOT EXISTS "VaultDocumentVersion" (
  "id" SERIAL PRIMARY KEY,
  "documentId" INTEGER NOT NULL,
  "versionNo" INTEGER NOT NULL,
  "fileUrl" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "mimeType" TEXT,
  "sizeBytes" INTEGER NOT NULL DEFAULT 0,
  "note" TEXT,
  "uploadedById" INTEGER,
  "uploadedByName" TEXT,
  "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "VaultDocumentVersion_documentId_idx" ON "VaultDocumentVersion"("documentId");

CREATE TABLE IF NOT EXISTS "VaultAccessLog" (
  "id" SERIAL PRIMARY KEY,
  "companyId" INTEGER NOT NULL,
  "documentId" INTEGER NOT NULL,
  "versionId" INTEGER,
  "employeeId" INTEGER,
  "action" TEXT NOT NULL,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "VaultAccessLog_documentId_idx" ON "VaultAccessLog"("documentId");
CREATE INDEX IF NOT EXISTS "VaultAccessLog_companyId_employeeId_at_idx" ON "VaultAccessLog"("companyId", "employeeId", "at");

CREATE TABLE IF NOT EXISTS "VaultStar" (
  "id" SERIAL PRIMARY KEY,
  "documentId" INTEGER NOT NULL,
  "employeeId" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "VaultStar_documentId_employeeId_key" ON "VaultStar"("documentId", "employeeId");
CREATE INDEX IF NOT EXISTS "VaultStar_employeeId_idx" ON "VaultStar"("employeeId");
