-- "Book a demo" requests from the public website (18 Dec 2026).
CREATE TABLE IF NOT EXISTS "DemoRequest" (
  "id"          SERIAL PRIMARY KEY,
  "companyName" TEXT NOT NULL,
  "contactName" TEXT NOT NULL,
  "email"       TEXT NOT NULL,
  "phone"       TEXT NOT NULL,
  "requirement" TEXT,
  "sourcePage"  TEXT,
  "status"      TEXT NOT NULL DEFAULT 'NEW',
  "notes"       TEXT,
  "ipAddress"   TEXT,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "DemoRequest_createdAt_idx" ON "DemoRequest"("createdAt");
