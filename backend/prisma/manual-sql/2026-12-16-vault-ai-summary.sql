-- Vault AI summary (16 Dec 2026): "Summarize this file", saved once per file version.
-- Read and written with plain SQL in VaultService (not in the Prisma model), so the app
-- keeps working before this is applied; summaries just aren't saved until then.
ALTER TABLE "VaultDocumentVersion" ADD COLUMN IF NOT EXISTS "aiSummary" JSONB;
ALTER TABLE "VaultDocumentVersion" ADD COLUMN IF NOT EXISTS "aiSummaryAt" TIMESTAMP(3);
