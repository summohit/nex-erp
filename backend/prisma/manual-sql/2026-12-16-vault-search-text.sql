-- Document Vault: search inside files (16 Dec 2026).
-- The text of each uploaded version (PDF, Word, Excel, PowerPoint, CSV, TXT), read once.
-- NULL = not read yet (the backend fills these in the background after start).
ALTER TABLE "VaultDocumentVersion" ADD COLUMN IF NOT EXISTS "contentText" TEXT;
