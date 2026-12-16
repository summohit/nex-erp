-- Document Vault audit log (16 Dec 2026). Super Admin only; rows older than 30 days are deleted by the backend.
CREATE TABLE IF NOT EXISTS "VaultAuditLog" (
  "id" SERIAL PRIMARY KEY,
  "companyId" INTEGER NOT NULL,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actorId" INTEGER,
  "actorName" TEXT,
  "action" TEXT NOT NULL,
  "targetType" TEXT NOT NULL,
  "targetId" INTEGER,
  "targetName" TEXT,
  "path" TEXT,
  "details" TEXT
);
CREATE INDEX IF NOT EXISTS "VaultAuditLog_companyId_at_idx" ON "VaultAuditLog"("companyId", "at");
CREATE INDEX IF NOT EXISTS "VaultAuditLog_companyId_action_idx" ON "VaultAuditLog"("companyId", "action");
CREATE INDEX IF NOT EXISTS "VaultAuditLog_actorId_idx" ON "VaultAuditLog"("actorId");
