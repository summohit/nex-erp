-- Document Vault sub-folders and folder audience (16 Dec 2026).
-- parentId NULL = top-level folder; audience NULL = same as parent (Everyone at the top),
-- so every existing folder keeps showing to the same people.
ALTER TABLE "VaultFolder" ADD COLUMN IF NOT EXISTS "parentId" INTEGER;
ALTER TABLE "VaultFolder" ADD COLUMN IF NOT EXISTS "audience" JSONB;
CREATE INDEX IF NOT EXISTS "VaultFolder_parentId_idx" ON "VaultFolder"("parentId");
