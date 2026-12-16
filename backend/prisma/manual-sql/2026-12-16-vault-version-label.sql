-- Vault version history (16 Dec 2026): optional name for a version, like Google Drive's "Name this version".
ALTER TABLE "VaultDocumentVersion" ADD COLUMN IF NOT EXISTS "label" TEXT;
