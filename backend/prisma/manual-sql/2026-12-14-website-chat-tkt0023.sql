-- TKT-0023 (14 Dec 2026): website chat start form, categories, helpdesk name, accent colour.
-- Additive only: new nullable columns / columns with defaults. Safe to run more than once.
ALTER TABLE "ChatWidgetConfig" ADD COLUMN IF NOT EXISTS "accentColor" TEXT;
ALTER TABLE "ChatWidgetConfig" ADD COLUMN IF NOT EXISTS "agentDisplayName" TEXT;
ALTER TABLE "ChatWidgetConfig" ADD COLUMN IF NOT EXISTS "requireVisitorForm" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ChatWidgetConfig" ADD COLUMN IF NOT EXISTS "categories" JSONB;
ALTER TABLE "ChatConversation" ADD COLUMN IF NOT EXISTS "visitorCompany" TEXT;
ALTER TABLE "ChatConversation" ADD COLUMN IF NOT EXISTS "category" TEXT;
